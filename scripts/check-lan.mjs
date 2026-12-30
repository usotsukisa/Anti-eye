import dgram from 'node:dgram';
import os from 'node:os';

const UDP_PORT = 3848;
const VIRTUAL_RE =
  /clash|mihomo|tun|tap|wintun|wireguard|tailscale|zerotier|vethernet|wsl|docker|vmware|virtualbox|hyper-v|vpn|sing-box|nekoray|loopback/i;

console.log('=== 本机物理局域网 IPv4 ===');
for (const [name, list] of Object.entries(os.networkInterfaces())) {
  if (!list) continue;
  for (const a of list) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const tag = VIRTUAL_RE.test(name) || a.address.startsWith('198.18.') || a.address.startsWith('169.254.')
      ? '[虚拟/跳过]'
      : '[物理 LAN]';
    console.log(`  ${tag} ${name}: ${a.address} (mask ${a.netmask})`);
  }
}

console.log(`\n=== 监听 UDP ${UDP_PORT}（持续 5 秒）===`);
const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
let count = 0;
sock.on('message', (msg, rinfo) => {
  count++;
  try {
    const p = JSON.parse(msg.toString('utf8'));
    console.log(
      `  [${rinfo.address}:${rinfo.port}] ${p.platform}/${p.deviceName} type=${p.type} phase=${p.phase} cycle=${p.cycleCount ?? '-'} break=${p.breakType ?? '-'} elapsed=${Math.round((p.elapsedMs || 0) / 1000)}s`,
    );
  } catch {
    console.log(`  [${rinfo.address}:${rinfo.port}] raw=${msg.length}B`);
  }
});
sock.on('error', (err) => console.error('Socket error:', err.message));
sock.bind(UDP_PORT, '0.0.0.0');

setTimeout(() => {
  sock.close();
  console.log(`\n监听结束，共收到 ${count} 个局域网同步包。`);
  process.exit(0);
}, 5000);
