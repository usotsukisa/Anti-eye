import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAntiEyeServer } from './server.js';

export * from './server.js';
export * from './db.js';
export * from './arbiter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 仅在作为独立进程直接启动时监听端口
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const defaultWebDist = path.resolve(__dirname, '..', '..', 'web', 'dist');
  const webDistDir =
    process.env.ANTI_EYE_WEB_DIST ||
    (fs.existsSync(defaultWebDist) ? defaultWebDist : undefined);

  startAntiEyeServer({ webDistDir })
    .then((handle) => {
      console.log(`\n👁  Anti-Eye 跨端同步服务已启动`);
      console.log(`   本地地址: http://localhost:${handle.port}`);
      if (handle.lanUrls.length > 0) {
        console.log(`   局域网地址 (Android 手机直连):`);
        for (const u of handle.lanUrls) {
          console.log(`   → ${u}`);
        }
      }
      console.log(`   WebSocket: ws://localhost:${handle.port}/ws\n`);

      const shutdown = async () => {
        console.log('\n正在保存数据并优雅关闭 Anti-Eye 服务...');
        await handle.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Anti-Eye 服务启动失败:', err);
      process.exit(1);
    });
}
