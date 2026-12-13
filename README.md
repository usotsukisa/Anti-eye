# Anti-Eye · 跨平台 Material Design 3 护眼助手

> **专为 Windows + Android 无缝衔接使用场景打造**：以“你的双眼”而非“单台设备”为计时主体。离开电脑刷手机时自动接续倒计时，双端空闲达到休息阈值时自动重置，全界面采用 **Material Design 3 (MD3)** 范式设计。

---

## 核心特性

- **Windows ↔ Android 无缝接力**：基于绝对时间戳 + 活跃租约的全局状态机。PC 用眼 15 分钟后离开，若在自然休息阈值（默认 20 秒）内解锁手机，手机自动接续剩余 5 分钟；全设备空闲 ≥ 20 秒自动清零，绝不误报。
- **多端并发去重统计**：PC 与手机同时亮屏不双倍扣减倒计时，后端采用**扫描线时间区间并集归并**统计每日真实用眼时长与双端占比。
- **Windows 原生护眼体验**：
  - 系统级键鼠空闲监听（`powerMonitor.getSystemIdleTime()`）+ 锁屏/休眠监听；
  - 系统托盘实时倒计时与右键快捷菜单；
  - 多显示器置顶半透明毛玻璃 MD3 护眼远眺遮罩（温和 / 严格模式）；
  - **内置零配置同步服务**：打开桌面端即自动在局域网启动同步服务，手机扫码 3 秒配对。
- **Material Design 3 动态视觉**：
  - 5 套护眼动态调色板（森语护眼绿 / 晴海微蓝 / 暖阳琥珀 / 经典柔薰紫 / 微霞陶暖）+ 浅色/深色/跟随系统；
  - 自适应响应式布局：桌面端左侧 `NavigationRail`，Android 手机底部 `NavigationBar`。

---

## 一、快速启动（Windows 桌面成品）

确保已安装 **Node.js 22.5+ / 24+**（内置 SQLite，无需额外编译环境）：

```powershell
# 1. 安装依赖（如已安装可跳过）
npm install

# 2. 构建全部模块
npm run build

# 3. 启动 Windows 桌面成品（自动内嵌同步后端，监听 3847 端口）
npm run start:desktop
```

### 打包为 Windows 独立便携 `.exe`
```powershell
npm run package:win
```
生成的成品位于 `apps/desktop/release/Anti-Eye-1.0.0-Windows-Portable.exe`，双击即可在任意 Windows 电脑运行。

---

## 二、Android 手机端使用指南

### 方式 1：3 秒扫码即用（Android PWA，推荐立刻体验）
1. 启动 Windows 桌面端（或运行 `npm run start:server`）。
2. 点击右上角 **二维码图标**，使用 Android 手机浏览器（Chrome / Edge）扫描二维码（确保手机与电脑在同一 Wi-Fi）。
3. 页面会自动填入你的同步房间密钥并实时连接！
4. 在 Android 浏览器右上角菜单点击 **「添加到主屏幕 / 安装应用」**，即可获得全屏独立的 Material Design 3 体验。

### 方式 2：获取原生 Android `.apk`（含系统级亮息屏后台服务）
仓库已内置：
- Capacitor 工程配置：`apps/web/capacitor.config.ts`
- Kotlin 亮息屏保活前台服务：`apps/android-native/EyeGuardService.kt`
- Capacitor 原生桥接插件：`apps/android-native/EyeGuardPlugin.kt`
- 云端自动打包流水线：`.github/workflows/build-release.yml`

将本仓库推送至 GitHub 后，在 **Actions → Build Windows EXE & Android APK** 点击运行，无需在本机安装 Android Studio，即可直接下载编译好的 `Anti-Eye-Android-APK` 与 `Anti-Eye-Windows-Portable.exe`！

---

## 三、出门在外也能同步：一键上云部署

默认内置局域网模式适合在家/办公室 Wi-Fi 下私有同步；如果你经常在外面用 4G/5G 流量与电脑同步，可任选以下方式部署同步服务：

- **Docker（自有 VPS / 家用 NAS / Tailscale）**：
  ```bash
  docker build -t anti-eye .
  docker run -d --name anti-eye -p 3847:3847 -v anti_eye_data:/app/data anti-eye
  ```
- **Render 免费云部署**：推送到 GitHub 后在 Render 导入仓库，自动识别根目录 `render.yaml` 一键上线。

上线后，在 Windows 与 Android 的 **「设备 → 同步服务器地址」** 填入你的公网地址和相同的「私人同步密钥」即可随时随地无缝同步。

---

## 四、项目结构

```text
Anti-eye/
├── docs/development-doc.md         # 完整架构与接口开发文档
├── packages/shared/                # 跨端共享状态机、区间去重算法与协议定义
├── apps/server/                    # Node.js + WebSocket + SQLite 实时同步服务
├── apps/web/                       # Material Design 3 React 前端 & Android PWA
├── apps/desktop/                   # Windows Electron 桌面端（托盘/空闲感知/多屏遮罩）
├── apps/android-native/            # Android Kotlin 前台服务与 Capacitor 插件
└── .github/workflows/              # GitHub Actions 自动构建 EXE & APK
```
