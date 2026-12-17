# 远眺 · FarLook (v2.1)

极简、零配置、零后端的 **Windows + Android** 跨平台护眼提醒工具，采用 **Material Design 3 (Material You)** 设计语言。

## 核心亮点

1. **零点击远眺闭环（20-20-20 科学护眼）**
   - **提前 15 秒轻预告**：正忙时可顺手一键推迟 5 分钟；
   - **到点自动开始远眺**：无需点击按钮，直接进入 20 秒远眺倒计时；
   - **结束自动恢复**：Windows 播放柔和风铃并自动收起遮罩，Android 轻震两下（哒-哒），无需盯着屏幕倒数。
2. **零配置局域网无感接力（UDP Port 3848）**
   - 无需 IP、无需扫码、无需服务器、无需登录账号；
   - 电脑与手机处于同一 Wi-Fi 时自动接力累计用眼时长、同步休息动作与偏好设置；
   - 外出切换 4G/5G 时自动进入纯本地单机静默守护，零网络耗电、绝无断连红字。
3. **极简双页 MD3 界面**
   - 仅保留「**护眼**」与「**设置**」两页，内置 5 套 Material You 护眼主题色与浅/自动/深色自适应。
4. **原生平台体验打磨**
   - **Windows 桌面端**：内置主进程引擎（彻底移除 HTTP/SQLite/WebSocket）、系统键鼠空闲与锁屏感知、全屏与常见游戏自动防打扰（一局结束后再温和提醒）、托盘极致省内存模式（关闭窗口销毁渲染进程）。
   - **Android 原生端**：前台常驻通知栏自带系统级实时倒计时（Chronometer）+ 快捷操作按钮（「立即远眺」「暂停/恢复」）、划掉后台卡片计数不归零、固定 Release 正式签名支持覆盖升级无缝保留权限。

## 工程结构

- `packages/shared`：零依赖纯 TypeScript 状态机与 UDP 协议定义（含单元测试）
- `apps/web`：Material Design 3 双页极简前端（React 19 + Vite）
- `apps/desktop`：Windows Electron 桌面端（主进程引擎 + UDP 接力 + 游戏防打扰 + 极致省内存托盘）
- `apps/android-native`：Android Kotlin 原生前台守护服务、UDP 接力与 Capacitor 注入脚本

## 开发与构建

```bash
npm install
npm test
npm run build
npm run package:win
```
