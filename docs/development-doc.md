# Anti-Eye 跨平台护眼助手开发文档

> **文档版本**：v1.0  
> **适用范围**：桌面端（Windows / macOS / Linux）+ 移动端（Android / iOS）+ 云端实时同步服务  
> **核心定位**：以**“人的用眼连续性”**而非“单台设备时长”为计时主体的跨端无缝接力护眼工具。

---

## 1. 产品背景与核心痛点

### 1.1 传统护眼工具的局限
市面上的护眼工具大多只统计单台设备的使用时间，这在多设备无缝切换的现代场景下存在明显盲区：
- **接力漏报**：在电脑前连续工作 18 分钟后离开，拿起手机继续刷 5 分钟。两台设备各自认为“用眼未满 20 分钟”，导致眼睛实际高强度用眼 23 分钟却没有任何提醒。
- **重复打扰**：在电脑上已经完成 20 秒远眺休息，拿起手机却立刻又弹出休息提醒；或者电脑息屏后，手机和电脑同时弹窗。
- **统计失真**：电脑亮屏看资料的同时刷手机，两端独立计时叠加导致统计出的“用眼时长”大于真实流逝时间。

### 1.2 核心设计理念
1. **全局单一真值（Single Source of Truth for Eye Strain）**：所有登录同一账号的设备共享同一个**全局用眼疲劳状态机**。
2. **无缝跨端接力（Seamless Handoff）**：设备 A 闲置后，若在“自然休息阈值”（如 20 秒）内设备 B 变为活跃，系统判定眼睛未得到充分休息，**无感接续**当前用眼计时；若所有设备空闲时间均达到休息阈值，则自动重置计时，不打扰用户。
3. **精准定向提醒**：到达休息时间时，优先仅在**当前正在使用的活跃设备**上提醒；在任意设备完成/推迟休息后，其余设备秒级同步状态。
4. **低打扰、低功耗、隐私优先**：仅采集“活跃/空闲状态与时间戳”，绝不记录具体按键、屏幕内容或应用隐私。

---

## 2. 功能需求规划

### 2.1 MVP（V1.0 核心闭环）

| 模块 | 功能点 | 详细说明 |
| :--- | :--- | :--- |
| **护眼规则引擎** | 20-20-20 护眼模式 | 默认每用眼 20 分钟提醒远眺 20 秒（可自定义时长）。 |
| | 短休 + 长休组合 | 如：每 20 分钟短休 20 秒，每完成 3 轮短休触发 1 次 5 分钟长休。 |
| | 提醒强度模式 | 支持「温和气泡（可推迟 2/5 分钟）」与「专注遮罩（全屏模糊倒计时）」。 |
| **活跃状态感知** | 桌面端状态监听 | 监听键鼠空闲时间、锁屏/解锁、休眠/唤醒、全屏应用防打扰。 |
| | 移动端状态监听 | 监听亮屏/息屏、解锁状态（Android 前台保活 + UsageStats；iOS 结合 Screen Time API / 灵动岛与推送）。 |
| **跨端同步接力** | 实时状态同步 | 桌面端与移动端秒级同步当前阶段、累计用眼时长与下次休息时间。 |
| | 无缝接力与自然重置 | 跨设备切换间隔 < 休息阈值时接续计时；全设备空闲 ≥ 休息阈值时自动清零。 |
| | 多端联动操作 | 任一端点击“开始休息 / 推迟 / 跳过 / 暂停”，其他端立即同步更新。 |
| **离线优先** | 断网本地运行 | 断网时仍正常倒计时与提醒，本地 SQLite 记录活跃区间与事件日志。 |
| | 联网自动合并 | 恢复联网后通过时间轴区间并集算法合并数据，无丢数、无双倍计数。 |
| **基础数据统计** | 护眼日报 / 周报 | 展示去重后的总用眼时长、各设备占比、休息达成率、最长连续用眼时长。 |

### 2.2 进阶规划（V1.1+）
- **智能防打扰**：识别全屏游戏、PPT 演示、视频会议（Zoom / Teams / 腾讯会议）自动降级为轻提示或暂缓提醒。
- **护眼辅助体验**：桌面端暖色护眼滤镜、眨眼提示微动画、眼保健操呼吸引导与白噪音。
- **系统级展示**：Windows/macOS 托盘实时倒计时、iOS 灵动岛（Live Activities）、Android/iOS 桌面小组件。
- **日历联动**：同步系统日历，会议期间自动切换勿扰。

---

## 3. 技术选型方案

### 3.1 客户端技术选型对比

| 维度 | 方案 A：Flutter 全平台（推荐个人/小团队） | 方案 B：Tauri 桌面 + React Native 移动（推荐极致轻量） |
| :--- | :--- | :--- |
| **覆盖平台** | Windows / macOS / Linux / Android / iOS | Tauri（桌面三端）+ Expo/RN（移动双端） |
| **代码复用率** | 极高（UI + 业务逻辑 90%+ 复用） | 中等（可抽离共享 TypeScript 状态机与 API SDK） |
| **桌面常驻资源** | 内存约 60–100 MB | 极低（内存约 25–45 MB，安装包 ~10 MB） |
| **系统底层 Hook** | 通过 FFI / MethodChannel 调用原生 API | 桌面用 Rust 直接调用 OS API；移动用原生模块 |
| **开发与维护成本** | **低**（单技术栈、单仓库） | 中高（需同时维护 Rust + Web + RN 工具链） |

> **选型建议**：
> - 若希望**最快上线全平台 MVP**，优先选择 **方案 A（Flutter + Dart）**。
> - 若极其看重桌面端常驻后台的**超低内存占用**且团队熟悉 Web/Rust，选择 **方案 B（Tauri 2.0 + React Native/Expo）**。
> - 本文档后续的**状态机模型、通信协议、数据库设计完全与前端框架解耦**，两种方案均可直接落地。

### 3.2 后端与同步服务选型

| 方案 | 技术栈 | 优势与适用场景 |
| :--- | :--- | :--- |
| **推荐方案（BaaS / 可自托管）** | **Supabase**（PostgreSQL + Realtime + Auth + Edge Functions） | 开箱即用用户鉴权、RLS 权限隔离、WebSocket Realtime 广播与在线状态，既可托管快速验证，也可 Docker 自部署。 |
| **备选方案（纯自建轻量后端）** | **Go（Fiber/Gin）或 Node.js（Fastify）+ PostgreSQL + Redis + WebSocket** | 完全可控的定时任务与长连接调度，适合自建服务器与高并发扩展。 |

---

## 4. 系统架构与核心算法（无缝接力设计）

### 4.1 总体架构图

```mermaid
flowchart TD
    subgraph Desktop["桌面端 (Windows / macOS / Linux)"]
        D_Hook["系统感知层 (键鼠空闲/锁屏/全屏检测)"]
        D_Engine["本地状态机与倒计时引擎"]
        D_DB[("本地 SQLite 缓存")]
        D_UI["系统托盘 / 休息遮罩窗"]
        D_Hook --> D_Engine
        D_Engine <--> D_DB
        D_Engine --> D_UI
    end

    subgraph Mobile["移动端 (Android / iOS)"]
        M_Hook["平台感知层 (亮息屏/Screen Time/推送)"]
        M_Engine["本地状态机与通知调度"]
        M_DB[("本地 SQLite 缓存")]
        M_UI["App 界面 / 灵动岛 / 通知"]
        M_Hook --> M_Engine
        M_Engine <--> M_DB
        M_Engine --> M_UI
    end

    subgraph Cloud["云端同步服务 (Sync Service)"]
        WS["Realtime WebSocket 网关"]
        API["REST Sync & Auth API"]
        Arbiter["全局用眼状态仲裁器 (State Arbiter)"]
        Push["推送服务 (APNs / FCM)"]
        PG[("PostgreSQL 数据库")]
        WS <--> Arbiter
        API <--> Arbiter
        Arbiter <--> PG
        Arbiter --> Push
    end

    D_Engine <-->|"WebSocket / HTTPS"| WS
    D_Engine <-->|"离线日志同步"| API
    M_Engine <-->|"WebSocket / HTTPS"| WS
    M_Engine <-->|"离线日志同步"| API
    Push -->|"静默唤醒 / 灵动岛更新"| M_Hook
```

### 4.2 核心设计原则：为什么不要“每秒同步倒计时”？
跨端同步计时器最容易踩的坑是每秒通过网络同步一次剩余秒数，这会导致移动端耗电飙升、弱网下倒计时跳变。

**正确解法：基于“绝对时间戳 + 设备活跃租约”的确定性推导模型**
- 云端不广播“还剩 19 分 58 秒”，而是广播一个确定性快照：
  - 当前阶段 `phase = ACTIVE`
  - 已累计有效用眼时长 `accumulated_ms`
  - 本次活跃段开始时刻 `segment_started_at`（UTC 毫秒）
  - 预计触发休息的绝对时刻 `next_break_at`（UTC 毫秒）
  - 乐观锁版本号 `version`
- 客户端拿到快照后，直接用**本地单调时钟**计算 `remaining = next_break_at - now_synced`，**零网络请求即可流畅渲染每秒倒计时**。
- 仅在以下时机产生网络通信：
  1. 设备状态变化（活跃 ↔ 空闲、锁屏/解锁）
  2. 用户交互（开始休息、完成休息、推迟、跳过、暂停）
  3. 活跃期间的低频租约续期心跳（每 30–60 秒一次，防止设备异常断电/闪退导致云端误判其一直在线）

### 4.3 全局用眼状态机

```mermaid
stateDiagram-v2
    [*] --> IDLE: 初始状态(全设备空闲)

    IDLE --> ACTIVE: 任一设备活跃 (空闲 >= 阈值则清零，否则无缝接力)

    ACTIVE --> IDLE: 全设备空闲或租约超时 (记录 last_active_at)
    ACTIVE --> BREAK_DUE: 当前时间 >= next_break_at

    BREAK_DUE --> RESTING: 任一端进入休息倒计时
    BREAK_DUE --> SNOOZED: 任一端点击推迟(如 +5 min)
    BREAK_DUE --> ACTIVE: 任一端点击跳过(重置本轮)
    BREAK_DUE --> IDLE: 所有设备持续空闲 >= 休息时长(自然休息完成)

    SNOOZED --> BREAK_DUE: 推迟时间结束
    SNOOZED --> IDLE: 所有设备空闲 >= 自然休息阈值

    RESTING --> ACTIVE: 休息倒计时结束且设备活跃(轮次+1)
    RESTING --> IDLE: 休息倒计时结束且设备空闲

    ACTIVE --> PAUSED: 手动暂停 / 进入勿扰时段
    PAUSED --> ACTIVE: 手动恢复 / 勿扰结束
```

### 4.4 跨端无缝接力核心流程

```mermaid
sequenceDiagram
    participant PC as 桌面端 (PC)
    participant Server as 云端状态仲裁器
    participant Phone as 手机端 (Mobile)

    Note over PC,Phone: 规则：用眼 20min，短休 20s（自然休息重置阈值 = 20s）

    PC->>Server: 14:00:00 DEVICE_ACTIVE
    Server-->>PC: state.updated (ACTIVE, next_break_at=14:20:00, v1)
    Server-->>Phone: state.updated (ACTIVE, next_break_at=14:20:00, v1)

    Note over PC: 14:15:00 用户离开电脑，30s 无键鼠输入
    PC->>Server: 14:15:30 DEVICE_IDLE (last_input_at=14:15:00)
    Note over Server: 无其他活跃设备，进入 IDLE，累计用眼=15min，last_active_at=14:15:00

    Note over Phone: 情况 A：14:15:10 用户解锁手机（离线间隙仅 10s < 20s）
    Phone->>Server: 14:15:10 DEVICE_ACTIVE
    Note over Server: 判定为无缝接力！保留已用眼 15min，剩余 5min
    Server-->>Phone: state.updated (ACTIVE, next_break_at=14:20:10, active_device=Phone, v3)
    Server-->>PC: state.updated (ACTIVE, next_break_at=14:20:10, active_device=Phone, v3)

    Note over Phone: 14:20:10 到达休息时间
    Server-->>Phone: break.trigger (仅向当前活跃的手机弹出强提醒)
    Phone->>Server: 14:20:30 BREAK_COMPLETED
    Server-->>PC: state.updated (IDLE/ACTIVE 重置, cycle_count+1, v4)
    Server-->>Phone: state.updated (重置完成, v4)
```

### 4.5 边界场景处理规则

1. **多设备同时活跃（防双倍计时）**：
   - 当 PC 与手机同时处于 `ACTIVE` 状态时，全局用眼速度仍为 **1x（实时流逝速度）**，绝不累加为 2x。
   - 统计表在计算每日总用眼时长时，对所有设备的 `activity_segments` 执行**时间区间并集归并（Sweep-Line Merge）**，既可得到真实的“总用眼时长”，也可单独展示“PC 活跃时长”与“手机活跃时长”。
2. **设备异常掉线（断电/强杀进程）**：
   - 每个活跃设备在云端持有租约 `lease_expires_at = now + 90s`（客户端每 45s 续期一次）。
   - 若超时未续期，仲裁器自动将其标记为 `IDLE`，并将该设备的结束时间回溯至 `last_heartbeat_at`，避免因断电导致一直误判在用眼。
3. **跨设备时钟偏差校准**：
   - 客户端启动及重连时请求 `GET /v1/time`，用往返时间（RTT）估算偏差：
     $$\text{offset} = T_{\text{server}} - \frac{T_{\text{send}} + T_{\text{recv}}}{2}$$
   - 所有上报与比对均使用 `local_now + offset`，防止 PC 与手机系统时间相差几分钟导致接力判定失效。
4. **断网离线同步**：
   - 客户端本地持久化事件队列 `pending_events`（含幂等 `event_id` 和校准后时间戳）。
   - 恢复联网后批量提交至 `/v1/sync/batch`，服务端按时间顺序重放事件，合并区间并下发最新快照。

---

## 5. 各平台系统感知与工程避坑指南

不同操作系统对后台运行与输入监听的权限策略差异极大，以下是工程落地的核心方案：

### 5.1 Windows
- **空闲检测**：调用 Win32 API `GetLastInputInfo` 计算距离上次键鼠输入的毫秒数（每秒本地轮询一次，开销可忽略）。
- **锁屏/休眠**：注册 `WTSRegisterSessionNotification` 监听 `WTS_SESSION_LOCK` / `WTS_SESSION_UNLOCK`，结合 `WM_POWERBROADCAST` 监听休眠唤醒。
- **全屏防打扰**：调用 `SHQueryUserNotificationState` 判断是否处于 `QUNS_BUSY` / `QUNS_RUNNING_D3D_FULL_SCREEN` / `QUNS_PRESENTATION_MODE`。
- **多屏休息遮罩**：枚举所有显示器边界，为每个屏幕创建置顶半透明无边框窗口（`AlwaysOnTop` + 淡入淡出）。

### 5.2 macOS
- **空闲检测**：调用 CoreGraphics 的 `CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType)`（无需辅助功能敏感权限即可读取基础空闲时间）。
- **锁屏/息屏**：监听 `NSDistributedNotificationCenter` 的 `com.apple.screenIsLocked` / `com.apple.screenIsUnlocked` 与 `NSWorkspace.screensDidSleepNotification`。
- **菜单栏常驻**：`NSStatusItem` 实时显示剩余分钟数（如 `👁 14m`），支持右键快速推迟或暂停。

### 5.3 Android
- **亮屏/解锁监听**：通过轻量级 **Foreground Service（前台服务）** 动态注册广播接收器：
  - `Intent.ACTION_USER_PRESENT`（解锁，标记 `ACTIVE`）
  - `Intent.ACTION_SCREEN_OFF`（息屏，标记 `IDLE`）
- **防杀后台与数据补全**：
  - 引导用户开启“忽略电池优化”。
  - 可选申请 `PACKAGE_USAGE_STATS` 权限，在 App 唤醒或定时同步时拉取系统级屏幕使用记录，补全进程被国产 ROM 清理期间的漏报区间。
- **提醒方式**：常规采用高优先级通知；开启严格模式时申请 `SYSTEM_ALERT_WINDOW`（悬浮窗）或使用 `Full-Screen Intent` 展示全屏远眺引导页。

### 5.4 iOS（重点合规方案）
> **关键限制**：iOS 严格禁止普通第三方 App 在后台无限常驻监听系统亮屏/锁屏事件。切勿采用播放无声音乐保活等违规手段（会导致 App Store 审核被拒及严重耗电）。

**推荐合规组合方案（4 层协同）**：
1. **Screen Time API (`DeviceActivity` + `FamilyControls`)**：
   - iOS 15+ 原生支持，允许用户在授权后通过 `DeviceActivityMonitorExtension` 监听屏幕使用时间里程碑事件，**即使主 App 未运行，系统也会在达到用眼阈值时触发扩展回调**。
2. **本地定时通知预调度（Local Notifications）**：
   - 每次同步收到最新的 `next_break_at`，立即向 `UNUserNotificationCenter` 调度一条精准定时通知；若用户在桌面端提前休息或重置，云端发送 **APNs 静默推送（Silent Push）** 唤醒 iOS 客户端取消旧通知并重新调度。
3. **Live Activities（灵动岛与锁屏实时活动）**：
   - 使用 `ActivityKit` + `Text(timerInterval: ...)` 渲染系统级原生倒计时，完全由系统刷新，**零额外 App 耗电**；通过 APNs Push-to-Update 实时同步桌面端的暂停/重置状态。
4. **Apple 快捷指令自动化（极客增强，可选）**：
   - 提供内置引导，让用户一键配置“打开常用 App 时自动触发 Anti-Eye 活跃上报”快捷指令，进一步提升 iOS 无缝接力灵敏度。

---

## 6. 数据库设计

以下表结构基于 **PostgreSQL**（客户端本地 SQLite 保留精简子集用于离线缓存）。

### 6.1 核心表结构（SQL）

```sql
-- 1. 用户护眼规则配置表
CREATE TABLE user_settings (
    user_id               UUID PRIMARY KEY,
    work_duration_sec     INT NOT NULL DEFAULT 1200,      -- 单轮用眼时长（默认 20 分钟）
    short_break_sec       INT NOT NULL DEFAULT 20,        -- 短休时长（默认 20 秒）
    long_break_sec        INT NOT NULL DEFAULT 300,       -- 长休时长（默认 5 分钟）
    cycles_per_long_break INT NOT NULL DEFAULT 3,         -- 每几轮触发一次长休
    auto_reset_idle_sec   INT NOT NULL DEFAULT 20,        -- 全设备空闲多久视为完成自然短休
    idle_detect_sec       INT NOT NULL DEFAULT 45,        -- 桌面无键鼠操作多久判定为设备空闲
    reminder_mode         TEXT NOT NULL DEFAULT 'gentle', -- gentle | strict
    dnd_start_time        TIME,                           -- 免打扰开始时间（如 23:00）
    dnd_end_time          TIME,                           -- 免打扰结束时间（如 07:30）
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 用户设备注册表
CREATE TABLE devices (
    device_id          UUID PRIMARY KEY,
    user_id            UUID NOT NULL,
    device_name        TEXT NOT NULL,                     -- 如 "My Windows PC" / "iPhone 16"
    platform           TEXT NOT NULL,                     -- windows | macos | linux | android | ios
    push_token         TEXT,                              -- APNs / FCM Token
    is_active          BOOLEAN NOT NULL DEFAULT FALSE,
    last_input_at      TIMESTAMPTZ,
    lease_expires_at   TIMESTAMPTZ,
    last_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_devices_user_id ON devices(user_id);

-- 3. 全局实时用眼状态快照表（每用户一行）
CREATE TABLE eye_state_snapshots (
    user_id               UUID PRIMARY KEY,
    phase                 TEXT NOT NULL DEFAULT 'IDLE',   -- IDLE | ACTIVE | BREAK_DUE | RESTING | SNOOZED | PAUSED
    accumulated_active_ms BIGINT NOT NULL DEFAULT 0,      -- 当前轮已累计用眼毫秒数（不含当前正在进行的活跃段）
    active_segment_start  TIMESTAMPTZ,                    -- 当前连续活跃段开始时间
    last_active_at        TIMESTAMPTZ,                    -- 最近一次有设备活跃的时间（用于计算接力间隙）
    next_break_at         TIMESTAMPTZ,                    -- 预计触发下次休息的绝对时间戳
    snooze_until          TIMESTAMPTZ,                    -- 推迟截止时间
    cycle_count           INT NOT NULL DEFAULT 0,         -- 当前已完成短休轮次
    primary_device_id     UUID,                           -- 当前优先接收提醒的主活跃设备
    version               BIGINT NOT NULL DEFAULT 1,      -- 单调递增乐观锁版本
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 活跃用眼区间日志表（用于离线合并与精准统计）
CREATE TABLE activity_segments (
    id          UUID PRIMARY KEY,
    user_id     UUID NOT NULL,
    device_id   UUID NOT NULL REFERENCES devices(device_id),
    started_at  TIMESTAMPTZ NOT NULL,
    ended_at    TIMESTAMPTZ NOT NULL,
    source      TEXT NOT NULL DEFAULT 'realtime',         -- realtime | offline_sync | usage_stats
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_segments_user_time ON activity_segments(user_id, started_at, ended_at);

-- 5. 休息履约记录表
CREATE TABLE break_records (
    id            UUID PRIMARY KEY,
    user_id       UUID NOT NULL,
    device_id     UUID,
    break_type    TEXT NOT NULL,                          -- short | long | auto_rest
    scheduled_at  TIMESTAMPTZ NOT NULL,
    completed_at  TIMESTAMPTZ,
    duration_sec  INT NOT NULL DEFAULT 0,
    status        TEXT NOT NULL,                          -- completed | skipped | snoozed | auto_rested
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_breaks_user_time ON break_records(user_id, created_at);
```

---

## 7. API 与实时通信协议设计

### 7.1 REST API 清单

| 方法与路径 | 说明 | 核心请求 / 响应说明 |
| :--- | :--- | :--- |
| `GET /v1/time` | 时钟偏移校准 | 返回 `{ "server_time_ms": 1765607591000 }` |
| `POST /v1/devices/register` | 注册/更新当前设备信息 | 提交 `device_id`, `platform`, `device_name`, `push_token` |
| `GET /v1/settings` / `PUT /v1/settings` | 读写用户护眼规则配置 | 修改配置后通过 WebSocket 广播 `settings.updated` |
| `GET /v1/state` | 拉取最新全局状态快照 | 断网重连或冷启动时用于状态对齐 |
| `POST /v1/sync/batch` | 离线增量日志批量同步 | 提交离线事件数组与活跃区间，返回最新 `eye_state_snapshot` |
| `GET /v1/stats/summary?range=7d` | 获取护眼统计报告 | 返回去重总用眼时长、分设备时长、休息达成率、按小时分布 |

### 7.2 WebSocket 实时事件协议

**连接地址**：`wss://api.anti-eye.app/v1/realtime?token=<JWT>&device_id=<UUID>`

#### 客户端上报事件（Client -> Server）
```json
// 1. 设备变为活跃 / 续期心跳
{
  "type": "device.active",
  "event_id": "evt_01J9...",
  "device_id": "dev_pc_01",
  "client_ts_ms": 1765607600000
}

// 2. 设备进入空闲（附带真实最后输入时间，避免把空闲检测窗口算作活跃）
{
  "type": "device.idle",
  "event_id": "evt_01J9...",
  "device_id": "dev_pc_01",
  "last_input_ts_ms": 1765607555000,
  "client_ts_ms": 1765607600000
}

// 3. 用户执行休息动作（start | complete | snooze | skip | pause | resume）
{
  "type": "break.action",
  "event_id": "evt_01J9...",
  "device_id": "dev_phone_01",
  "action": "snooze",
  "snooze_sec": 300,
  "client_ts_ms": 1765608800000
}
```

#### 服务端下发事件（Server -> Client）
```json
// 1. 全局状态更新广播（所有在线设备均收到）
{
  "type": "state.updated",
  "version": 42,
  "state": {
    "phase": "ACTIVE",
    "accumulated_active_ms": 900000,
    "active_segment_start_ms": 1765608510000,
    "next_break_at_ms": 1765608810000,
    "cycle_count": 1,
    "primary_device_id": "dev_phone_01",
    "active_device_ids": ["dev_phone_01"]
  }
}

// 2. 到达休息时间定向提醒指令
{
  "type": "break.trigger",
  "version": 43,
  "target_device_id": "dev_phone_01",
  "break_type": "short",
  "duration_sec": 20,
  "reminder_mode": "gentle"
}
```

---

## 8. 交互体验与防打扰设计原则

护眼工具最容易被用户卸载的原因不是“功能少”，而是**打断心流令人烦躁**。UI/UX 设计需严格遵守以下原则：

1. **三段式渐进提醒**：
   - **提前 30 秒预警**：系统托盘图标柔和脉冲 / 顶部出现极细微进度条，不抢占窗口焦点，让用户从容收尾手头的代码或消息。
   - **到达休息点**：平滑淡入柔和的低饱和度护眼绿/暖灰毛玻璃提示层，默认提供 **「立即远眺 (20s)」** 和 **「推迟 2 分钟」** 快捷按钮。
   - **结束自动退场**：倒计时归零后播放一声柔和的木鱼/风铃提示音（可静音），遮罩自动淡出，无需用户手动点击关闭。
2. **多端状态透明可视化**：
   - 界面清晰展示当前同步状态，例如：`🖥️ PC 已用眼 14m → 📱 手机接力中 · 距休息 6m`，让用户直观感受到跨端无缝衔接的价值。
3. **零阻力应急退出**：
   - 即便在“严格模式”下，也保留紧急跳过手势（如长按 3 秒或快捷键），避免紧急会议或线上故障处理时卡死屏幕。

---

## 9. 安全、隐私与性能指标

### 9.1 隐私与安全
- **最小化数据采集**：仅上传设备活跃/空闲时间戳与休息记录，不采集窗口标题、URL、按键内容或位置信息。
- **传输与存储安全**：全链路 TLS 1.3 加密；使用 JWT + Refresh Token 鉴权；数据库启用 Row Level Security（RLS），确保用户只能访问自身数据。
- **数据可导出与一键删除**：支持导出 JSON/CSV 护眼记录与一键注销清除云端数据。

### 9.2 性能与功耗目标（SLO）
- **同步延迟**：同局域网或正常移动网络下，跨端状态同步 P95 延迟 **< 500 ms**。
- **桌面端资源**：后台常驻 CPU 占用 **< 0.5%**，内存占用 **< 50 MB**（Tauri）/ **< 100 MB**（Flutter）。
- **移动端功耗**：息屏后停止所有高频定时器与轮询，24 小时后台耗电占比 **< 1%**。

---

## 10. 推荐项目目录结构（Monorepo）

以 **Flutter + Supabase** 为例（若选 Tauri + RN，可将 `apps/client` 拆分为 `apps/desktop` 与 `apps/mobile` 并增加 `packages/core-state`）：

```text
Anti-eye/
├── docs/
│   └── development-doc.md         # 本文档
├── apps/
│   └── anti_eye_app/              # 客户端主工程 (Flutter 跨 5 端)
│       ├── lib/
│       │   ├── core/
│       │   │   ├── state_machine/ # 确定性护眼状态机与时钟校准
│       │   │   ├── sync/          # WebSocket + 离线队列同步引擎
│       │   │   └── storage/       # 本地 SQLite (Drift)
│       │   ├── platform/          # 分平台系统感知适配层
│       │   │   ├── desktop_idle/  # Win32 / macOS / Linux FFI 监听
│       │   │   ├── android_svc/   # Android 前台服务与 UsageStats 桥接
│       │   │   └── ios_bridge/    # iOS Screen Time & Live Activities 桥接
│       │   └── features/          # 计时主页、休息遮罩、统计报表、设置页
│       ├── windows/ macos/ linux/ android/ ios/
└── backend/
    ├── supabase/
    │   ├── migrations/            # PostgreSQL 表结构迁移脚本
    │   └── functions/             # 状态仲裁器、批量同步合并、APNs/FCM 推送
    └── tests/                     # 状态机与区间归并单元测试
```

---

## 11. 分阶段开发路线图与验证清单

### Phase 1：核心协议与云端状态仲裁器（第 1–2 周）
- 完成 PostgreSQL 建表、Auth 鉴权、时间校准接口。
- 实现服务端状态仲裁器（租约超时、接力间隙判定、区间并集归并算法）。
- 编写完整的状态机单元测试，覆盖所有边界条件。

### Phase 2：桌面端 MVP（第 3–4 周）
- 跑通 Windows/macOS 键鼠空闲监听、锁屏监听与全屏防打扰检测。
- 完成系统托盘倒计时、多显示器护眼休息遮罩、本地 SQLite 离线存储。
- 接入 WebSocket 实时同步。

### Phase 3：移动端 MVP 与跨端无缝接力联调（第 5–7 周）
- Android：完成前台服务亮息屏监听、高优先级提醒、UsageStats 离线补全。
- iOS：完成本地定时通知调度、APNs 静默更新、Live Activities 灵动岛与 Screen Time API 接入。
- 双端联合压测无缝接力场景。

### Phase 4：数据可视化、打磨与发布（第 8 周）
- 实现跨端去重统计报表（日/周用眼趋势、休息达成率）。
- 优化安装包体积、签名公证（Windows 代码签名、macOS Notarization）、上架应用商店或开源发布。

### 核心验收测试用例清单
- [ ] **无缝接力**：PC 用眼 15 分钟后停止操作，10 秒后解锁手机，手机端准确显示剩余 5 分钟，到点仅手机提醒。
- [ ] **自然休息重置**：PC 用眼 15 分钟后离开，30 秒后（≥ 20 秒阈值）解锁手机，计时自动清零重新从 20 分钟开始。
- [ ] **双端同时活跃去重**：PC 与手机同时亮屏操作 10 分钟，全局计时只前进 10 分钟，统计报表去重总时长为 10 分钟。
- [ ] **多端状态联动**：PC 弹出休息遮罩后，在手机端点击“推迟 5 分钟”，PC 遮罩在 1 秒内自动消失。
- [ ] **断网恢复**：手机开启飞行模式使用 12 分钟后恢复联网，PC 与统计报表正确同步并合并该段用眼时长。
- [ ] **异常断电**：PC 活跃期间直接强制结束进程/断网，90 秒租约到期后云端自动回退状态为 `IDLE`，不持续误计用眼。
