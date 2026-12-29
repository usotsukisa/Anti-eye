import dgram from 'node:dgram';
import os from 'node:os';
import type { UdpRelayPacket } from '@anti-eye/shared';

const UDP_PORT = 3848;
const PEER_IP_TTL_MS = 10 * 60 * 1000;

const VIRTUAL_IFACE_RE =
  /clash|mihomo|tun|tap|wintun|wireguard|tailscale|zerotier|vethernet|wsl|docker|vmware|virtualbox|hyper-v|vpn|sing-box|nekoray|loopback/i;

function isVirtualOrNonLanIp(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true; // APIPA link-local
  if (a === 198 && (b === 18 || b === 19)) return true; // Clash/Mihomo TUN Fake-IP
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  return false;
}

function isValidIpv4(ip: string): boolean {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

interface LanInterfaceInfo {
  name: string;
  address: string;
  broadcast: string;
}

function getPhysicalLanInterfaces(): LanInterfaceInfo[] {
  const result: LanInterfaceInfo[] = [];
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list || VIRTUAL_IFACE_RE.test(name)) continue;
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal || !addr.netmask) continue;
      if (isVirtualOrNonLanIp(addr.address)) continue;
      const ipParts = addr.address.split('.').map(Number);
      const maskParts = addr.netmask.split('.').map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const broadcast = ipParts.map((p, i) => (p | (~maskParts[i] & 255)) >>> 0).join('.');
        result.push({ name, address: addr.address, broadcast });
      }
    }
  }
  return result;
}

/**
 * 零配置局域网 UDP 接力（Port 3848）：
 * - 显式跳过 FlClash/Mihomo/TUN/WSL/VirtualBox 等虚拟网卡，为每块物理局域网网卡绑定独立发包套接字，
 *   确保 192.168.x.255 与 255.255.255.255 100% 走真实家庭网口，不被 VPN 路由劫持；
 * - 记住并持久化对端局域网 IP 后同时单播直达（也支持可选手动对端 IP 兜底）。
 */
export class UdpPeerRelay {
  private recvSocket: dgram.Socket | null = null;
  private senderSockets = new Map<string, dgram.Socket>();
  private ready = false;
  private knownPeerIps = new Map<string, number>();
  private manualPeerIp: string | null = null;
  private lastPeerIp: string | null = null;

  constructor(
    private selfDeviceId: string,
    private onPacket: (packet: UdpRelayPacket, senderIp: string) => void,
  ) {}

  setInitialPeers(lastPeerIp: string | null, manualPeerIp: string | null): void {
    this.lastPeerIp = lastPeerIp && isValidIpv4(lastPeerIp) ? lastPeerIp.trim() : null;
    this.manualPeerIp = manualPeerIp && isValidIpv4(manualPeerIp) ? manualPeerIp.trim() : null;
  }

  setManualPeerIp(ip: string | null): void {
    this.manualPeerIp = ip && isValidIpv4(ip) ? ip.trim() : null;
  }

  getLocalLanIps(): string[] {
    return getPhysicalLanInterfaces().map((i) => i.address);
  }

  getActivePeerIp(): string | null {
    const now = Date.now();
    let newestIp: string | null = null;
    let newestTs = 0;
    for (const [ip, ts] of this.knownPeerIps.entries()) {
      if (now - ts <= PEER_IP_TTL_MS && ts > newestTs) {
        newestTs = ts;
        newestIp = ip;
      }
    }
    return newestIp || this.manualPeerIp || this.lastPeerIp;
  }

  start(): void {
    if (this.recvSocket) return;
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.recvSocket = sock;

      sock.on('error', () => {
        // 静默容错，绝不影响本地护眼主流程
      });

      sock.on('message', (msg, rinfo) => {
        try {
          const pkt = JSON.parse(msg.toString('utf8')) as UdpRelayPacket;
          if (!pkt || pkt.v !== 2 || !pkt.deviceId || pkt.deviceId === this.selfDeviceId) {
            return;
          }
          const senderIp = rinfo?.address || '';
          if (senderIp && !isVirtualOrNonLanIp(senderIp)) {
            this.knownPeerIps.set(senderIp, Date.now());
            this.lastPeerIp = senderIp;
          }
          this.onPacket(pkt, senderIp);
        } catch {
          // ignore non-FarLook UDP traffic
        }
      });

      sock.bind(UDP_PORT, '0.0.0.0', () => {
        try {
          sock.setBroadcast(true);
          this.ready = true;
          this.refreshSenderSockets();
        } catch {
          this.ready = false;
        }
      });
    } catch {
      this.recvSocket = null;
    }
  }

  private refreshSenderSockets(): LanInterfaceInfo[] {
    const lans = getPhysicalLanInterfaces();
    const activeAddrs = new Set(lans.map((l) => l.address));

    for (const [addr, sock] of this.senderSockets.entries()) {
      if (!activeAddrs.has(addr)) {
        try {
          sock.close();
        } catch {
          // ignore
        }
        this.senderSockets.delete(addr);
      }
    }

    for (const lan of lans) {
      if (this.senderSockets.has(lan.address)) continue;
      try {
        const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        s.on('error', () => {
          // ignore per-interface errors
        });
        s.bind(0, lan.address, () => {
          try {
            s.setBroadcast(true);
          } catch {
            // ignore
          }
        });
        this.senderSockets.set(lan.address, s);
      } catch {
        // ignore
      }
    }
    return lans;
  }

  broadcast(packet: UdpRelayPacket): void {
    if (!this.recvSocket || !this.ready) return;
    const buf = Buffer.from(JSON.stringify(packet), 'utf8');
    const now = Date.now();
    const lans = this.refreshSenderSockets();

    // 1. 组装单播目标（已发现的对端 IP + 持久化的上次对端 IP + 手动兜底 IP）
    const unicastTargets = new Set<string>();
    for (const [ip, lastSeen] of this.knownPeerIps.entries()) {
      if (now - lastSeen <= PEER_IP_TTL_MS) {
        unicastTargets.add(ip);
      } else {
        this.knownPeerIps.delete(ip);
      }
    }
    if (this.lastPeerIp && !isVirtualOrNonLanIp(this.lastPeerIp)) {
      unicastTargets.add(this.lastPeerIp);
    }
    if (this.manualPeerIp && !isVirtualOrNonLanIp(this.manualPeerIp)) {
      unicastTargets.add(this.manualPeerIp);
    }

    // 2. 通过每块真实物理网卡发送子网广播 + 255.255.255.255 + 单播（彻底绕过 FlClash TUN！）
    if (lans.length > 0) {
      for (const lan of lans) {
        const sender = this.senderSockets.get(lan.address) || this.recvSocket;
        const targets = new Set<string>([lan.broadcast, '255.255.255.255', ...unicastTargets]);
        for (const target of targets) {
          try {
            sender.send(buf, 0, buf.length, UDP_PORT, target);
          } catch {
            // ignore unreachable target
          }
        }
      }
    } else {
      // 兜底：若未识别出独立物理网卡，仍通过主 socket 发送
      const targets = new Set<string>(['255.255.255.255', ...unicastTargets]);
      for (const target of targets) {
        try {
          this.recvSocket.send(buf, 0, buf.length, UDP_PORT, target);
        } catch {
          // ignore
        }
      }
    }
  }

  stop(): void {
    this.ready = false;
    this.knownPeerIps.clear();
    for (const s of this.senderSockets.values()) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    this.senderSockets.clear();
    if (this.recvSocket) {
      try {
        this.recvSocket.close();
      } catch {
        // ignore
      }
      this.recvSocket = null;
    }
  }
}
