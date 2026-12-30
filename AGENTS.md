# 远眺 · FarLook

Windows + Android 零后端护眼提醒（MD3 双页前端 + Electron 主进程引擎 + Kotlin 原生前台守护 + 局域网 UDP 3848 同步）。

## 源码导航
- 共享状态机与 UDP 协议：`packages/shared/src/{types,engine,engine.test}.ts`
- MD3 主题与样式真值：`apps/web/src/theme/{md3.ts,styles.css}`、合成提示音 `apps/web/src/services/audio.ts`
- 跨端前端桥接：`apps/web/src/services/platform.ts`、Capacitor 配置 `apps/web/capacitor.config.json`
- Windows 主进程：`apps/desktop/src/{main,preload,udpRelay,soundPlayer,gameDetector,updater}.ts`
- Android 原生守护与构建注入：`apps/android-native/{EyeGuardService,EyeGuardPlugin,PreBreakBubbleOverlay,MainActivity,BootReceiver}.kt`、`patch-android-project.mjs`

## 隐藏约束（改前必读）
- **跨端联改**：修改 `UdpRelayPacket` 或休息状态机时，同步更新 `packages/shared`、`apps/desktop/src/main.ts` 与 `apps/android-native/EyeGuardService.kt`；版本号以 `apps/desktop/package.json` 为权威，提交前跑 `npm run check && npm test && npm run build`。
- **升级身份不可变**：保持 Android `appId = "com.antieye.app"`（沿用 GitHub Secrets 固定 Release Keystore 与 `versionCode = 100 + run_number`）与 Windows `appId = "com.antieye.desktop"`，确保双端覆盖升级无缝保留权限与设置。
- **平台边界**：Android WebView 内保持注销 Service Worker（防覆盖升级白屏），`EyeGuardService` 保持 `stopWithTask="false"`；游戏防打扰入口仅对 Windows 桌面端可见。
- **发版与联调**：推送后用 `scripts/watch-release.ps1` 静默盯 CI 并拉取 Release APK（避免 `gh run watch` 全屏刷屏）；排查局域网同步跑 `npm run check:lan`。
- **代码审查与封板**：准备发版或做行为审查时，先读 [CODING_STANDARDS.md](CODING_STANDARDS.md)。
