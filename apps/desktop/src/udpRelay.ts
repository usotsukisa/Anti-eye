import dgram from 'node:dgram';
import os from 'node:os';
import type { UdpRelayPacket } from '@anti-eye/shared';

const UDP_PORT = 3848;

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
 * 零配置局域网 UDP 广播接力（Port 3848）：
 * 无需 IP、无需扫码、无需服务器，同 Wi-Fi 下 Windows 与 Android 自动互相接力。
 */
export class UdpPeerRelay {
  private socket: dgram.Socket | null = null;
  private ready = false;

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

      sock.on('message', (msg) => {
        try {
          const pkt = JSON.parse(msg.toString('utf8')) as UdpRelayPacket;
          if (!pkt || pkt.v !== 2 || !pkt.deviceId || pkt.deviceId === this.selfDeviceId) {
            return;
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
    for (const target of getBroadcastTargets()) {
      try {
        this.socket.send(buf, 0, buf.length, UDP_PORT, target);
      } catch {
        // ignore unreachable interface
      }
    }
  }

  stop(): void {
    this.ready = false;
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
