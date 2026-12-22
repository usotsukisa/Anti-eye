import dgram from 'node:dgram';
import os from 'node:os';
import type { UdpRelayPacket } from '@anti-eye/shared';

const UDP_PORT = 3848;
const PEER_IP_TTL_MS = 5 * 60 * 1000;

function getBroadcastTargets(): string[] {
  const targets = new Set<string>(['255.255.255.255']);
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal || !addr.netmask) continue;
      const ipParts = addr.address.split('.').map(Number);
      const maskParts = addr.netmask.split('.').map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((p, i) => (p | (~maskParts[i] & 255)) >>> 0).join('.');
        targets.add(bcast);
      }
    }
  }
  return Array.from(targets);
}

/**
 * 零配置局域网 UDP 接力（Port 3848）：
 * - 广播自动发现 + 记住对端 IP 后自动单播直达（彻底避免路由器过滤/限速广播包导致双端不同步）；
 * - 关键动作支持双发防丢包。
 */
export class UdpPeerRelay {
  private socket: dgram.Socket | null = null;
  private ready = false;
  private knownPeerIps = new Map<string, number>();

  constructor(
    private selfDeviceId: string,
    private onPacket: (packet: UdpRelayPacket) => void,
  ) {}

  start(): void {
    if (this.socket) return;
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.socket = sock;

      sock.on('error', () => {
        // 静默容错，绝不影响本地护眼主流程
      });

      sock.on('message', (msg, rinfo) => {
        try {
          const pkt = JSON.parse(msg.toString('utf8')) as UdpRelayPacket;
          if (!pkt || pkt.v !== 2 || !pkt.deviceId || pkt.deviceId === this.selfDeviceId) {
            return;
          }
          if (rinfo?.address) {
            this.knownPeerIps.set(rinfo.address, Date.now());
          }
          this.onPacket(pkt);
        } catch {
          // ignore non-Anti-Eye UDP traffic
        }
      });

      sock.bind(UDP_PORT, () => {
        try {
          sock.setBroadcast(true);
          this.ready = true;
        } catch {
          this.ready = false;
        }
      });
    } catch {
      this.socket = null;
    }
  }

  broadcast(packet: UdpRelayPacket): void {
    if (!this.socket || !this.ready) return;
    const buf = Buffer.from(JSON.stringify(packet), 'utf8');
    const now = Date.now();
    const targets = new Set<string>(getBroadcastTargets());

    for (const [ip, lastSeen] of this.knownPeerIps.entries()) {
      if (now - lastSeen <= PEER_IP_TTL_MS) {
        targets.add(ip);
      } else {
        this.knownPeerIps.delete(ip);
      }
    }

    for (const target of targets) {
      try {
        this.socket.send(buf, 0, buf.length, UDP_PORT, target);
      } catch {
        // ignore unreachable interface
      }
    }
  }

  stop(): void {
    this.ready = false;
    this.knownPeerIps.clear();
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
    }
  }
}
