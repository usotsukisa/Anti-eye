import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const androidDir = path.resolve(__dirname, '..', 'web', 'android');
const javaPkgDir = path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'antieye', 'app');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const appBuildGradle = path.join(androidDir, 'app', 'build.gradle');
const rootBuildGradle = path.join(androidDir, 'build.gradle');

if (!fs.existsSync(androidDir)) {
  console.error('未找到 Capacitor Android 工程，请先运行 npx cap add android');
  process.exit(1);
}

// 1. 注入 v2.0 纯净版 Kotlin 原生守护服务与插件源码（零第三方网络/扫码库依赖！）
fs.mkdirSync(javaPkgDir, { recursive: true });
for (const file of ['PreBreakBubbleOverlay.kt', 'EyeGuardService.kt', 'EyeGuardPlugin.kt', 'BootReceiver.kt', 'MainActivity.kt']) {
  fs.copyFileSync(path.join(__dirname, file), path.join(javaPkgDir, file));
}
for (const obsolete of ['MainActivity.java', 'OfflineStore.kt']) {
  const f = path.join(javaPkgDir, obsolete);
  if (fs.existsSync(f)) fs.unlinkSync(f);
}

// 2. 在根 build.gradle 加入 Kotlin Gradle Plugin
let rootGradle = fs.readFileSync(rootBuildGradle, 'utf8');
if (!rootGradle.includes('kotlin-gradle-plugin')) {
  rootGradle = rootGradle.replace(
    'dependencies {',
    'dependencies {\n        classpath "org.jetbrains.kotlin:kotlin-gradle-plugin:2.0.21"',
  );
  fs.writeFileSync(rootBuildGradle, rootGradle, 'utf8');
}

// 3. 在 app/build.gradle 中加入 Kotlin 插件与统一 Java/Kotlin 21 Toolchain（移除 OkHttp/ZXing，大幅瘦身）
let gradle = fs.readFileSync(appBuildGradle, 'utf8');
if (!gradle.includes('org.jetbrains.kotlin.android')) {
  gradle = gradle.replace(
    "apply plugin: 'com.android.application'",
    "apply plugin: 'com.android.application'\napply plugin: 'org.jetbrains.kotlin.android'",
  );
}
if (!gradle.includes('jvmToolchain(21)')) {
  gradle += `
kotlin {
    jvmToolchain(21)
}
`;
}
if (!gradle.includes('compileOptions')) {
  gradle = gradle.replace(
    'android {',
    `android {
    compileOptions {
        sourceCompatibility JavaVersion.VERSION_21
        targetCompatibility JavaVersion.VERSION_21
    }`,
  );
}

// 3.5 自动递增 versionCode 与固定正式 Release 签名配置（覆盖升级无缝保留权限）
const rawCode = Number(process.env.ANDROID_VERSION_CODE || 1);
const versionCode = Number.isFinite(rawCode) ? 100 + rawCode : 101;
const versionName = (process.env.ANDROID_VERSION_NAME || '2.2.0').trim();
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`);

if (!gradle.includes('antiEyeRelease')) {
  gradle += `
android {
    signingConfigs {
        antiEyeRelease {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath != null && file(ksPath).exists()) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.antiEyeRelease
        }
    }
}
`;
}

fs.writeFileSync(appBuildGradle, gradle, 'utf8');

// 4. 在 AndroidManifest.xml 注入最小必要权限（移除 CAMERA）、前台服务（stopWithTask=false）与开机自启
let manifest = fs.readFileSync(manifestPath, 'utf8');
const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.CHANGE_WIFI_MULTICAST_STATE',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
];

for (const perm of requiredPermissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '<application',
      `<uses-permission android:name="${perm}" />\n    <application`,
    );
  }
}

if (!manifest.includes('.EyeGuardService')) {
  const serviceXml = `
        <service
            android:name=".EyeGuardService"
            android:enabled="true"
            android:exported="false"
            android:stopWithTask="false"
            android:foregroundServiceType="dataSync" />

        <receiver
            android:name=".BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
            </intent-filter>
        </receiver>
    </application>`;
  manifest = manifest.replace('</application>', serviceXml);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// 5. 替换 Android 启动图标（全部 DPI mipmap + 自适应图标 XML）
const customResDir = path.join(__dirname, 'res');
const targetResDir = path.join(androidDir, 'app', 'src', 'main', 'res');
function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}
if (fs.existsSync(customResDir)) {
  for (const oldFile of [
    path.join(targetResDir, 'drawable', 'ic_launcher_background.xml'),
    path.join(targetResDir, 'drawable-v24', 'ic_launcher_foreground.xml'),
  ]) {
    if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
  }
  copyDirRecursive(customResDir, targetResDir);
}

// 6. 确保 FileProvider 支持缓存目录内的更新 APK 安装
const filePathsXml = path.join(targetResDir, 'xml', 'file_paths.xml');
fs.mkdirSync(path.dirname(filePathsXml), { recursive: true });
if (fs.existsSync(filePathsXml)) {
  let xml = fs.readFileSync(filePathsXml, 'utf8');
  if (!xml.includes('farlook_updates')) {
    xml = xml.replace(
      '</paths>',
      '    <cache-path name="farlook_updates" path="updates/" />\n</paths>',
    );
    fs.writeFileSync(filePathsXml, xml, 'utf8');
  }
} else {
  fs.writeFileSync(
    filePathsXml,
    `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <external-path name="my_images" path="." />
    <cache-path name="farlook_updates" path="updates/" />
</paths>
`,
    'utf8',
  );
}

console.log('✅ 已成功将 远眺 · FarLook 原生守护服务与 MD3 图标注入 Capacitor Android 工程！');
