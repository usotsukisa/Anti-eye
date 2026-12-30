import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(rootDir, rel), 'utf8');
}

const errors = [];

// 1. 版本号单一真值校验（以 apps/desktop/package.json 为权威版本）
const desktopPkg = JSON.parse(read('apps/desktop/package.json'));
const canonicalVersion = desktopPkg.version;
const platformTs = read('apps/web/src/services/platform.ts');
const patchAndroid = read('apps/android-native/patch-android-project.mjs');

const webFallbackMatch = platformTs.match(/const FALLBACK_VERSION\s*=\s*'([^']+)'/);
if (!webFallbackMatch || webFallbackMatch[1] !== canonicalVersion) {
  errors.push(
    `版本不一致: apps/desktop/package.json=${canonicalVersion}, apps/web/src/services/platform.ts FALLBACK_VERSION=${webFallbackMatch?.[1] ?? '缺失'}`,
  );
}
const androidFallbackMatch = patchAndroid.match(/ANDROID_VERSION_NAME\s*\|\|\s*'([^']+)'/);
if (!androidFallbackMatch || androidFallbackMatch[1] !== canonicalVersion) {
  errors.push(
    `版本不一致: apps/desktop/package.json=${canonicalVersion}, apps/android-native/patch-android-project.mjs 默认版本=${androidFallbackMatch?.[1] ?? '缺失'}`,
  );
}

// 2. UdpRelayPacket 跨端协议字段校验（TS types.ts <-> Desktop main.ts <-> Android EyeGuardService.kt）
const sharedTypes = read('packages/shared/src/types.ts');
const desktopMain = read('apps/desktop/src/main.ts');
const androidService = read('apps/android-native/EyeGuardService.kt');

const udpInterfaceMatch = sharedTypes.match(/export interface UdpRelayPacket\s*\{([\s\S]*?)\}/);
if (!udpInterfaceMatch) {
  errors.push('未在 packages/shared/src/types.ts 中找到 UdpRelayPacket 定义');
} else {
  const fields = [...udpInterfaceMatch[1].matchAll(/^\s*([a-zA-Z0-9_]+)\??\s*:/gm)].map((m) => m[1]);
  // 跳过仅在特定消息里作为附加字段透传且在双方以不同结构构建的字段
  const requiredOnBoth = fields.filter((f) => !['action', 'snoozeSec', 'settings'].includes(f));
  for (const field of requiredOnBoth) {
    if (!desktopMain.includes(`${field}:`) && !desktopMain.includes(`${field},`)) {
      errors.push(`UDP 协议漂移: 字段 "${field}" 已在 types.ts 定义，但 apps/desktop/src/main.ts 未发送`);
    }
    if (!androidService.includes(`"${field}"`)) {
      errors.push(`UDP 协议漂移: 字段 "${field}" 已在 types.ts 定义，但 apps/android-native/EyeGuardService.kt 未读写`);
    }
  }
}

// 3. Electron IPC 通道三方一致（main.ts handle <-> preload.ts invoke）
const desktopPreload = read('apps/desktop/src/preload.ts');
const mainHandlers = new Set([...desktopMain.matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)].map((m) => m[1]));
const preloadInvokes = new Set([...desktopPreload.matchAll(/ipcRenderer\.invoke\(\s*'([^']+)'/g)].map((m) => m[1]));

for (const ch of mainHandlers) {
  if (!preloadInvokes.has(ch)) {
    errors.push(`Electron IPC 孤立处理器: main.ts 注册了 "${ch}" 但 preload.ts 未暴露`);
  }
}
for (const ch of preloadInvokes) {
  if (!mainHandlers.has(ch)) {
    errors.push(`Electron IPC 悬空调用: preload.ts 调用了 "${ch}" 但 main.ts 未注册`);
  }
}

// 4. Android Capacitor @PluginMethod 与 platform.ts 接口一致
const androidPlugin = read('apps/android-native/EyeGuardPlugin.kt');
const kotlinMethods = [...androidPlugin.matchAll(/@PluginMethod\s+fun\s+([a-zA-Z0-9_]+)\s*\(/g)].map((m) => m[1]);
const capInterfaceMatch = platformTs.match(/interface CapacitorEyeGuardPlugin\s*\{([\s\S]*?)\n\}/);
if (!capInterfaceMatch) {
  errors.push('未在 apps/web/src/services/platform.ts 找到 CapacitorEyeGuardPlugin 接口');
} else {
  const capInterfaceBody = capInterfaceMatch[1];
  for (const method of kotlinMethods) {
    if (!new RegExp(`\\b${method}\\??\\s*:`).test(capInterfaceBody)) {
      errors.push(`Android 插件漂移: EyeGuardPlugin.kt 定义了 @PluginMethod ${method}()，但 platform.ts 未声明`);
    }
  }
}

// 5. 关键发布与权限底线不可误删
const capConfig = JSON.parse(read('apps/web/capacitor.config.json'));
if (capConfig.appId !== 'com.antieye.app') {
  errors.push(`Android appId 被修改为 "${capConfig.appId}"（必须保持 "com.antieye.app" 以支持覆盖升级保留权限）`);
}
if (desktopPkg.build?.appId !== 'com.antieye.desktop') {
  errors.push(`Windows appId 被修改为 "${desktopPkg.build?.appId}"（必须保持 "com.antieye.desktop"）`);
}
if (!patchAndroid.includes('android:stopWithTask="false"')) {
  errors.push('patch-android-project.mjs 缺少 android:stopWithTask="false"');
}

// 6. GitHub Actions YAML 静态陷阱防线（防止在 if: 中直接引用 secrets.* 或使用不支持的表达式运算符）
const workflow = read('.github/workflows/build-release.yml');
workflow.split(/\r?\n/).forEach((line, idx) => {
  if (/^\s*if\s*:.*secrets\./.test(line)) {
    errors.push(`.github/workflows/build-release.yml:${idx + 1}: 禁止在 step if: 中直接引用 secrets.*，请通过 env: 传入 shell 判断`);
  }
  if (/\$\{\{[^}]*\s\+\s[^}]*\}\}/.test(line)) {
    errors.push(`.github/workflows/build-release.yml:${idx + 1}: GitHub Actions 表达式不支持 "+" 算术运算，请放到 Node/Shell 中计算`);
  }
});

if (errors.length > 0) {
  console.error('❌ 跨端契约与发布底线检查失败：');
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

console.log(
  `✅ 跨端契约校验通过（v${canonicalVersion} | ${mainHandlers.size} 个 IPC 通道 | ${kotlinMethods.length} 个 Android 原生方法）`,
);
