package com.antieye.app

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min

/**
 * Anti-Eye v2.0 纯净版 Android 原生护眼守护引擎：
 * 1. 单一可信状态机：息屏/切后台/划掉卡片后继续精准守护，状态持久化到 SharedPreferences；
 * 2. 0 点击闭环：默认 T-15s 轻预告 -> 到点自动进入 20s 远眺 -> 结束双震动提醒；
 * 3. 常驻通知栏实时倒计时（Chronometer）+ 快捷按钮（「立即远眺」「暂停/恢复」）；
 * 4. 零配置局域网 UDP 广播接力（Port 3848）：仅在 Wi-Fi 下自动与 Windows PC 无感接力，出门 4G/5G 零耗电静默运行。
 */
class EyeGuardService : Service() {

    companion object {
        const val PREFS_NAME = "anti_eye_v2_guard"
        const val KEY_ENABLED = "guard_enabled"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_SETTINGS_JSON = "settings_json"
        const val KEY_STATE_JSON = "state_json"
        const val KEY_LAST_PEER_IP = "last_peer_ip"
        const val KEY_MANUAL_PEER_IP = "manual_peer_ip"

        const val UDP_PORT = 3848

        const val CHANNEL_GUARD = "anti_eye_guard_v2"
        const val CHANNEL_PRE_WARN = "anti_eye_pre_warn_v2"
        const val CHANNEL_BREAK = "anti_eye_break_v2"

        const val NOTIF_GUARD_ID = 2001
        const val NOTIF_PRE_WARN_ID = 2002
        const val NOTIF_BREAK_ID = 2003

        const val ACTION_START = "com.antieye.app.ACTION_START"
        const val ACTION_UI_ACTION = "com.antieye.app.ACTION_UI_ACTION"
        const val ACTION_UI_SETTINGS = "com.antieye.app.ACTION_UI_SETTINGS"
        const val ACTION_TEST_SOUND = "com.antieye.app.ACTION_TEST_SOUND"
        const val ACTION_PREVIEW_BUBBLE = "com.antieye.app.ACTION_PREVIEW_BUBBLE"
        const val ACTION_SET_MANUAL_PEER_IP = "com.antieye.app.ACTION_SET_MANUAL_PEER_IP"
        const val ACTION_PING_LAN_SYNC = "com.antieye.app.ACTION_PING_LAN_SYNC"
        const val ACTION_NOTIF_START_REST = "com.antieye.app.ACTION_NOTIF_START_REST"
        const val ACTION_NOTIF_COMPLETE_REST = "com.antieye.app.ACTION_NOTIF_COMPLETE_REST"
        const val ACTION_NOTIF_TOGGLE_PAUSE = "com.antieye.app.ACTION_NOTIF_TOGGLE_PAUSE"
        const val ACTION_NOTIF_SNOOZE = "com.antieye.app.ACTION_NOTIF_SNOOZE"

        const val ACTION_STATE_UPDATE = "com.antieye.app.ACTION_STATE_UPDATE"
        const val EXTRA_ACTION_NAME = "action_name"
        const val EXTRA_SNOOZE_SEC = "snooze_sec"
        const val EXTRA_SETTINGS_PATCH = "settings_patch"
        const val EXTRA_SNAPSHOT_JSON = "snapshot_json"
        const val EXTRA_MANUAL_PEER_IP = "manual_peer_ip"

        @Volatile
        private var runningInstance: EyeGuardService? = null

        fun getSnapshotJson(context: Context): JSONObject {
            runningInstance?.let { return it.buildSnapshotJson() }
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val settings = parseSettings(prefs.getString(KEY_SETTINGS_JSON, null))
            val state = parseState(prefs.getString(KEY_STATE_JSON, null), settings)
            return JSONObject().apply {
                put("state", state.toJson(settings, System.currentTimeMillis()))
                put("settings", settings.toJson())
                put("lanSync", JSONObject().apply {
                    put("localIps", JSONArray(getLocalLanIpsStatic()))
                    put("peerIp", prefs.getString(KEY_LAST_PEER_IP, null) ?: JSONObject.NULL)
                    put("manualPeerIp", prefs.getString(KEY_MANUAL_PEER_IP, "") ?: "")
                })
            }
        }

        private fun isVirtualInterfaceName(name: String): Boolean {
            val n = name.lowercase()
            return n.startsWith("tun") || n.startsWith("tap") || n.startsWith("ppp") ||
                n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("dummy") ||
                n.startsWith("v4-") || n.contains("clash") || n.contains("vpn") || n.contains("wg")
        }

        private fun isVirtualOrNonLanIp(ip: String): Boolean {
            val p = ip.split(".").mapNotNull { it.toIntOrNull() }
            if (p.size != 4) return true
            if (p[0] == 127) return true
            if (p[0] == 169 && p[1] == 254) return true
            if (p[0] == 198 && (p[1] == 18 || p[1] == 19)) return true
            if (p[0] == 100 && p[1] in 64..127) return true
            return false
        }

        private fun getLocalLanIpsStatic(): List<String> {
            val ips = LinkedHashSet<String>()
            try {
                val ifaces = NetworkInterface.getNetworkInterfaces()
                while (ifaces != null && ifaces.hasMoreElements()) {
                    val iface = ifaces.nextElement()
                    if (!iface.isUp || iface.isLoopback || isVirtualInterfaceName(iface.name)) continue
                    for (ia in iface.interfaceAddresses) {
                        val addr = ia.address
                        if (addr is Inet4Address && !addr.isLoopbackAddress) {
                            val host = addr.hostAddress ?: continue
                            if (!isVirtualOrNonLanIp(host)) ips.add(host)
                        }
                    }
                }
            } catch (_: Exception) {
            }
            return ips.toList()
        }

        private fun defaultSettings(): SettingsData = SettingsData()

        private fun parseSettings(raw: String?): SettingsData {
            val s = defaultSettings()
            if (raw.isNullOrBlank()) return s
            return try {
                val j = JSONObject(raw)
                s.copy(
                    workDurationSec = j.optInt("workDurationSec", s.workDurationSec).coerceIn(30, 7200),
                    shortBreakSec = j.optInt("shortBreakSec", s.shortBreakSec).coerceIn(5, 600),
                    longBreakSec = j.optInt("longBreakSec", s.longBreakSec).coerceIn(30, 1800),
                    cyclesPerLongBreak = j.optInt("cyclesPerLongBreak", s.cyclesPerLongBreak).coerceIn(1, 10),
                    autoResetIdleSec = j.optInt("autoResetIdleSec", s.autoResetIdleSec).coerceIn(5, 600),
                    idleDetectSec = j.optInt("idleDetectSec", s.idleDetectSec).coerceIn(15, 600),
                    autoStartRest = j.optBoolean("autoStartRest", s.autoStartRest),
                    preBreakWarnSec = j.optInt("preBreakWarnSec", s.preBreakWarnSec).coerceIn(0, 120),
                    reminderMode = if (j.optString("reminderMode") == "strict") "strict" else "gentle",
                    soundEnabled = j.optBoolean("soundEnabled", s.soundEnabled),
                    dndEnabled = j.optBoolean("dndEnabled", s.dndEnabled),
                    dndStart = j.optString("dndStart", s.dndStart),
                    dndEnd = j.optString("dndEnd", s.dndEnd),
                    updatedAtMs = j.optLong("updatedAtMs", s.updatedAtMs),
                )
            } catch (_: Exception) {
                s
            }
        }

        private fun parseState(raw: String?, settings: SettingsData): StateData {
            val st = StateData()
            if (raw.isNullOrBlank()) return st
            return try {
                val j = JSONObject(raw)
                val now = System.currentTimeMillis()
                val rawPhase = j.optString("phase", "IDLE")
                val acc = j.optLong("accumulatedActiveMs", 0L).coerceAtLeast(0L)
                val segStart = if (j.isNull("activeSegmentStartMs")) null else j.optLong("activeSegmentStartMs", 0L).takeIf { it > 0L }
                val lastAct = if (j.isNull("lastActiveAtMs")) null else j.optLong("lastActiveAtMs", 0L).takeIf { it > 0L }
                val restEnd = if (j.isNull("restEndsAtMs")) null else j.optLong("restEndsAtMs", 0L).takeIf { it > 0L }
                val snoozeEnd = if (j.isNull("snoozeUntilMs")) null else j.optLong("snoozeUntilMs", 0L).takeIf { it > 0L }
                val cycle = j.optInt("cycleCount", 0).coerceAtLeast(0)
                val breakType = if (j.optString("currentBreakType") == "long") "long" else "short"

                // 若距上次保存已经自然息屏超时，则自动清零
                val effectiveLast = lastAct ?: segStart ?: j.optLong("updatedAtMs", now)
                if (rawPhase != "PAUSED" && (now - effectiveLast) >= settings.autoResetIdleSec * 1000L) {
                    StateData(phase = "IDLE", lastActiveAtMs = effectiveLast, updatedAtMs = now)
                } else {
                    StateData(
                        phase = rawPhase,
                        accumulatedActiveMs = acc,
                        activeSegmentStartMs = segStart,
                        lastActiveAtMs = lastAct,
                        restEndsAtMs = restEnd,
                        snoozeUntilMs = snoozeEnd,
                        currentBreakType = breakType,
                        cycleCount = cycle,
                        preBreakWarned = j.optBoolean("preBreakWarned", false),
                        phaseChangedAtMs = j.optLong("phaseChangedAtMs", 0L),
                        updatedAtMs = j.optLong("updatedAtMs", now),
                    )
                }
            } catch (_: Exception) {
                st
            }
        }
    }

    data class SettingsData(
        val workDurationSec: Int = 1200,
        val shortBreakSec: Int = 20,
        val longBreakSec: Int = 300,
        val cyclesPerLongBreak: Int = 3,
        val autoResetIdleSec: Int = 20,
        val idleDetectSec: Int = 45,
        val autoStartRest: Boolean = true,
        val preBreakWarnSec: Int = 15,
        val reminderMode: String = "gentle",
        val soundEnabled: Boolean = true,
        val dndEnabled: Boolean = false,
        val dndStart: String = "23:00",
        val dndEnd: String = "07:30",
        val updatedAtMs: Long = 0L,
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("workDurationSec", workDurationSec)
            put("shortBreakSec", shortBreakSec)
            put("longBreakSec", longBreakSec)
            put("cyclesPerLongBreak", cyclesPerLongBreak)
            put("autoResetIdleSec", autoResetIdleSec)
            put("idleDetectSec", idleDetectSec)
            put("autoStartRest", autoStartRest)
            put("preBreakWarnSec", preBreakWarnSec)
            put("reminderMode", reminderMode)
            put("soundEnabled", soundEnabled)
            put("dndEnabled", dndEnabled)
            put("dndStart", dndStart)
            put("dndEnd", dndEnd)
            put("gameModeAutoDetect", true)
            put("gameResumeDelaySec", 8)
            put("gameProcesses", JSONArray())
            put("updatedAtMs", updatedAtMs)
        }

        fun applyPatch(patch: JSONObject, now: Long): SettingsData {
            return copy(
                workDurationSec = if (patch.has("workDurationSec")) patch.optInt("workDurationSec", workDurationSec).coerceIn(30, 7200) else workDurationSec,
                shortBreakSec = if (patch.has("shortBreakSec")) patch.optInt("shortBreakSec", shortBreakSec).coerceIn(5, 600) else shortBreakSec,
                longBreakSec = if (patch.has("longBreakSec")) patch.optInt("longBreakSec", longBreakSec).coerceIn(30, 1800) else longBreakSec,
                cyclesPerLongBreak = if (patch.has("cyclesPerLongBreak")) patch.optInt("cyclesPerLongBreak", cyclesPerLongBreak).coerceIn(1, 10) else cyclesPerLongBreak,
                autoResetIdleSec = if (patch.has("autoResetIdleSec")) patch.optInt("autoResetIdleSec", autoResetIdleSec).coerceIn(5, 600) else autoResetIdleSec,
                idleDetectSec = if (patch.has("idleDetectSec")) patch.optInt("idleDetectSec", idleDetectSec).coerceIn(15, 600) else idleDetectSec,
                autoStartRest = if (patch.has("autoStartRest")) patch.optBoolean("autoStartRest", autoStartRest) else autoStartRest,
                preBreakWarnSec = if (patch.has("preBreakWarnSec")) patch.optInt("preBreakWarnSec", preBreakWarnSec).coerceIn(0, 120) else preBreakWarnSec,
                reminderMode = if (patch.has("reminderMode")) (if (patch.optString("reminderMode") == "strict") "strict" else "gentle") else reminderMode,
                soundEnabled = if (patch.has("soundEnabled")) patch.optBoolean("soundEnabled", soundEnabled) else soundEnabled,
                dndEnabled = if (patch.has("dndEnabled")) patch.optBoolean("dndEnabled", dndEnabled) else dndEnabled,
                dndStart = if (patch.has("dndStart")) patch.optString("dndStart", dndStart) else dndStart,
                dndEnd = if (patch.has("dndEnd")) patch.optString("dndEnd", dndEnd) else dndEnd,
                updatedAtMs = if (patch.has("updatedAtMs")) max(now, patch.optLong("updatedAtMs", now)) else now,
            )
        }
    }

    data class PeerData(
        val deviceId: String,
        val deviceName: String,
        val platform: String,
        val active: Boolean,
        val inGame: Boolean,
        val gameName: String?,
        val lastSeenMs: Long,
        val lastActiveMs: Long,
        val elapsedMs: Long,
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("deviceId", deviceId)
            put("deviceName", deviceName)
            put("platform", platform)
            put("active", active)
            put("inGame", inGame)
            put("gameName", gameName ?: JSONObject.NULL)
            put("lastSeenMs", lastSeenMs)
            put("lastActiveMs", lastActiveMs)
            put("elapsedMs", elapsedMs)
        }
    }

    data class StateData(
        var phase: String = "IDLE",
        var accumulatedActiveMs: Long = 0L,
        var activeSegmentStartMs: Long? = null,
        var lastActiveAtMs: Long? = null,
        var restEndsAtMs: Long? = null,
        var snoozeUntilMs: Long? = null,
        var currentBreakType: String = "short",
        var cycleCount: Int = 0,
        var preBreakWarned: Boolean = false,
        var peer: PeerData? = null,
        var handoffNotice: String? = null,
        var phaseChangedAtMs: Long = 0L,
        var updatedAtMs: Long = System.currentTimeMillis(),
    ) {
        fun effectiveActiveMs(now: Long): Long {
            val seg = if (phase == "ACTIVE" && activeSegmentStartMs != null) {
                max(0L, now - activeSegmentStartMs!!)
            } else {
                0L
            }
            return accumulatedActiveMs + seg
        }

        fun nextBreakAtMs(settings: SettingsData, now: Long): Long? {
            if (phase != "ACTIVE") return null
            val rem = max(0L, settings.workDurationSec * 1000L - effectiveActiveMs(now))
            return now + rem
        }

        fun toJson(settings: SettingsData, now: Long): JSONObject = JSONObject().apply {
            put("phase", phase)
            put("accumulatedActiveMs", accumulatedActiveMs)
            put("activeSegmentStartMs", activeSegmentStartMs ?: JSONObject.NULL)
            put("lastActiveAtMs", lastActiveAtMs ?: JSONObject.NULL)
            put("nextBreakAtMs", nextBreakAtMs(settings, now) ?: JSONObject.NULL)
            put("restEndsAtMs", restEndsAtMs ?: JSONObject.NULL)
            put("snoozeUntilMs", snoozeUntilMs ?: JSONObject.NULL)
            put("currentBreakType", currentBreakType)
            put("cycleCount", cycleCount)
            put("preBreakWarned", preBreakWarned)
            put("inGame", false)
            put("gameName", JSONObject.NULL)
            put("breakDeferredByGame", false)
            put("afterGame", false)
            put("peer", peer?.toJson() ?: JSONObject.NULL)
            put("handoffNotice", handoffNotice ?: JSONObject.NULL)
            put("phaseChangedAtMs", phaseChangedAtMs)
            put("updatedAtMs", updatedAtMs)
        }
    }

    private val stateLock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private lateinit var deviceId: String
    private val deviceName: String by lazy { Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android 手机" }

    private var settings = SettingsData()
    private var state = StateData()
    private var screenInteractive = true

    private var lastNotifUpdateMs = 0L
    private var lastNotifPhase = ""
    private var lastBeaconSentMs = 0L
    private var lastPersistMs = 0L
    private var lastRestCompletedAtMs = 0L

    // 悬浮气泡（15 秒轻预告 & 远眺倒计时灵动胶囊）
    private var bubbleOverlay: PreBreakBubbleOverlay? = null
    private var bubbleDismissedForCycle = false
    private var previewBubbleEndsAtMs = 0L

    // UDP 局域网零配置接力（通过 NetworkRequest 绑定物理 Wi-Fi 网络，彻底绕过 Clash/VPN 代理！）
    @Volatile
    private var isOnWifi = false
    @Volatile
    private var wifiNetwork: Network? = null
    @Volatile
    private var udpRunning = false
    @Volatile
    private var udpSocket: DatagramSocket? = null
    @Volatile
    private var lastPeerIp: InetAddress? = null
    @Volatile
    private var manualPeerIp: String = ""
    private var lastHandshakePeerId = ""
    private var lastHandshakeMs = 0L
    private var udpThread: Thread? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val now = System.currentTimeMillis()
            when (intent?.action) {
                Intent.ACTION_USER_PRESENT -> {
                    screenInteractive = true
                    synchronized(stateLock) { onLocalActiveLocked(now) }
                    updateMulticastLock()
                    persistAndBroadcast(forceNotif = true)
                    sendUdpPacketAsync("beacon")
                }
                Intent.ACTION_SCREEN_ON -> {
                    if (isScreenUnlocked()) {
                        screenInteractive = true
                        synchronized(stateLock) { onLocalActiveLocked(now) }
                        updateMulticastLock()
                        persistAndBroadcast(forceNotif = true)
                        sendUdpPacketAsync("beacon")
                    }
                }
                Intent.ACTION_SCREEN_OFF -> {
                    screenInteractive = false
                    bubbleOverlay?.dismiss()
                    synchronized(stateLock) { onLocalIdleLocked(now) }
                    updateMulticastLock()
                    persistAndBroadcast(forceNotif = true)
                    sendUdpPacketAsync("idle")
                }
            }
        }
    }

    private val tickRunnable = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            var notifNeeded = false
            var stateChanged = false
            var sendBeacon = false

            synchronized(stateLock) {
                val prevPhase = state.phase
                val prevWarned = state.preBreakWarned
                val prevCycle = state.cycleCount

                // 清理超过 45 秒未联系的对端在线态
                val peer = state.peer
                if (peer != null && (now - peer.lastSeenMs) > 45_000L && peer.active) {
                    state.peer = peer.copy(active = false)
                    stateChanged = true
                }

                // 若锁屏状态发生偏移，修正本地亮屏标记
                val unlockedNow = isScreenUnlocked()
                if (unlockedNow != screenInteractive) {
                    screenInteractive = unlockedNow
                    if (unlockedNow) onLocalActiveLocked(now) else onLocalIdleLocked(now)
                    updateMulticastLock()
                    notifNeeded = true
                    stateChanged = true
                }

                tickLocked(now)

                if (state.phase != prevPhase || state.preBreakWarned != prevWarned || state.cycleCount != prevCycle) {
                    notifNeeded = true
                    stateChanged = true
                }

                // 实时刷新悬浮气泡倒计时（15 秒预告 / 远眺中 / 预览气泡）
                syncBubbleOverlayLocked(now)

                // 每 15 秒刷新一次通知文案（Chronometer 自身每秒实时跳动），状态变化时立刻刷新
                if (notifNeeded || state.phase != lastNotifPhase || (now - lastNotifUpdateMs) >= 15_000L) {
                    notifNeeded = true
                }

                // Wi-Fi 活跃/休息/推迟状态下每 4 秒发送一次 UDP 心跳包，确保与电脑始终同步在同一秒
                if (isOnWifi && (screenInteractive || state.phase == "RESTING" || state.phase == "SNOOZED") && (now - lastBeaconSentMs) >= 4_000L) {
                    sendBeacon = true
                    lastBeaconSentMs = now
                }
            }

            if (notifNeeded) {
                updateGuardNotification()
            }
            if (stateChanged || (now - lastPersistMs) >= 15_000L) {
                persistState()
                lastPersistMs = now
            }
            if (stateChanged || screenInteractive) {
                broadcastSnapshotToUi()
            }
            if (sendBeacon) {
                sendUdpPacketAsync("beacon")
            }

            val nextDelay = if (screenInteractive || state.phase == "RESTING" || state.phase == "SNOOZED") 1000L else 10_000L
            mainHandler.postDelayed(this, nextDelay)
        }
    }

    override fun onCreate() {
        super.onCreate()
        runningInstance = this
        createNotificationChannels()

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        deviceId = prefs.getString(KEY_DEVICE_ID, null) ?: ("android-" + UUID.randomUUID().toString().take(8)).also {
            prefs.edit().putString(KEY_DEVICE_ID, it).apply()
        }
        prefs.edit().putBoolean(KEY_ENABLED, true).apply()
        manualPeerIp = (prefs.getString(KEY_MANUAL_PEER_IP, "") ?: "").trim()
        prefs.getString(KEY_LAST_PEER_IP, null)?.trim()?.takeIf { it.isNotBlank() }?.let { savedIp ->
            ioExecutor.execute {
                try {
                    lastPeerIp = InetAddress.getByName(savedIp)
                } catch (_: Exception) {
                }
            }
        }

        synchronized(stateLock) {
            settings = parseSettings(prefs.getString(KEY_SETTINGS_JSON, null))
            state = parseState(prefs.getString(KEY_STATE_JSON, null), settings)
            screenInteractive = isScreenUnlocked()
            if (screenInteractive && state.phase != "PAUSED" && state.phase != "RESTING" && state.phase != "SNOOZED" && state.phase != "BREAK_DUE") {
                onLocalActiveLocked(System.currentTimeMillis())
            }
        }

        // 注册锁屏/亮屏广播（Android 14+ 必须显式 RECEIVER_EXPORTED 接收系统广播）
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        ContextCompat.registerReceiver(this, screenReceiver, filter, ContextCompat.RECEIVER_EXPORTED)

        startForegroundSafely(buildGuardNotification())
        bubbleOverlay = PreBreakBubbleOverlay(
            context = this,
            onSnooze = {
                previewBubbleEndsAtMs = 0L
                handleAction("snooze", 300, broadcastUdp = true)
            },
            onDismissByUser = {
                previewBubbleEndsAtMs = 0L
                synchronized(stateLock) { bubbleDismissedForCycle = true }
            }
        )
        registerWifiMonitor()

        mainHandler.removeCallbacks(tickRunnable)
        mainHandler.post(tickRunnable)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundSafely(buildGuardNotification())

        val now = System.currentTimeMillis()
        when (intent?.action) {
            ACTION_NOTIF_START_REST -> {
                handleAction("start_rest", null, broadcastUdp = true)
            }
            ACTION_NOTIF_COMPLETE_REST -> {
                handleAction("complete_rest", null, broadcastUdp = true)
            }
            ACTION_NOTIF_TOGGLE_PAUSE -> {
                val target = synchronized(stateLock) {
                    if (state.phase == "PAUSED") "resume" else "pause"
                }
                handleAction(target, null, broadcastUdp = true)
            }
            ACTION_NOTIF_SNOOZE -> {
                handleAction("snooze", 300, broadcastUdp = true)
            }
            ACTION_UI_ACTION -> {
                val action = intent.getStringExtra(EXTRA_ACTION_NAME)
                val snooze = if (intent.hasExtra(EXTRA_SNOOZE_SEC)) intent.getIntExtra(EXTRA_SNOOZE_SEC, 300) else null
                if (!action.isNullOrBlank()) {
                    handleAction(action, snooze, broadcastUdp = true)
                }
            }
            ACTION_UI_SETTINGS -> {
                val raw = intent.getStringExtra(EXTRA_SETTINGS_PATCH)
                if (!raw.isNullOrBlank()) {
                    try {
                        val patch = JSONObject(raw)
                        synchronized(stateLock) {
                            settings = settings.applyPatch(patch, now)
                            state.updatedAtMs = now
                        }
                        persistSettings()
                        persistAndBroadcast(forceNotif = true)
                        sendUdpPacketAsync("settings")
                    } catch (_: Exception) {
                    }
                }
            }
            ACTION_TEST_SOUND -> {
                playChimeAsync("rest_start", force = true)
            }
            ACTION_PREVIEW_BUBBLE -> {
                synchronized(stateLock) {
                    bubbleDismissedForCycle = false
                    previewBubbleEndsAtMs = now + 8_000L
                    syncBubbleOverlayLocked(now)
                }
                playChimeAsync("pre_break", force = true)
            }
            ACTION_SET_MANUAL_PEER_IP -> {
                val ip = (intent.getStringExtra(EXTRA_MANUAL_PEER_IP) ?: "").trim()
                manualPeerIp = ip
                getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_MANUAL_PEER_IP, ip)
                    .apply()
                sendUdpPacketAsync("beacon")
                broadcastSnapshotToUi()
            }
            ACTION_PING_LAN_SYNC -> {
                sendUdpPacketAsync("beacon")
                broadcastSnapshotToUi()
            }
            else -> {
                // ACTION_START 或系统重启拉起：保持当前状态，只推送快照
                broadcastSnapshotToUi()
            }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // 用户从多任务划掉卡片时绝不重置计数，保持前台服务继续守护
        persistState()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        runningInstance = null
        mainHandler.removeCallbacksAndMessages(null)
        bubbleOverlay?.dismiss()
        unregisterWifiMonitor()
        stopUdpRelay()
        releaseMulticastLock()
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Exception) {
        }
        persistState()
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    // ==================== 核心状态机逻辑 ====================

    private fun onLocalActiveLocked(now: Long) {
        if (state.phase == "PAUSED" || state.phase == "RESTING" || state.phase == "SNOOZED" || state.phase == "BREAK_DUE") {
            return
        }

        // 检查是否自然息屏休息足够久
        val peerActive = state.peer?.active == true && (now - (state.peer?.lastSeenMs ?: 0L)) < 45_000L
        val lastAct = state.lastActiveAtMs
        if (!peerActive && lastAct != null && (now - lastAct) >= settings.autoResetIdleSec * 1000L) {
            state.accumulatedActiveMs = 0L
            state.cycleCount = 0
            state.preBreakWarned = false
            state.handoffNotice = null
        }

        if (state.phase == "IDLE") {
            state.phase = "ACTIVE"
            state.activeSegmentStartMs = now
        } else if (state.phase == "ACTIVE" && state.activeSegmentStartMs == null) {
            state.activeSegmentStartMs = now
        }
        state.lastActiveAtMs = now
        state.updatedAtMs = now
    }

    private fun onLocalIdleLocked(now: Long) {
        if (state.phase == "ACTIVE") {
            if (state.activeSegmentStartMs != null) {
                state.accumulatedActiveMs += max(0L, now - state.activeSegmentStartMs!!)
                state.activeSegmentStartMs = null
            }
            state.phase = "IDLE"
            state.lastActiveAtMs = now
            state.updatedAtMs = now
        }
    }

    private fun tickLocked(now: Long) {
        val workMs = settings.workDurationSec * 1000L

        // 1. 远眺倒计时结束 -> 自动完成 + 双震动提醒
        if (state.phase == "RESTING") {
            val ends = state.restEndsAtMs ?: now
            if (now >= ends) {
                val nextCycle = if (state.currentBreakType == "long") 0 else state.cycleCount + 1
                state.cycleCount = nextCycle
                state.currentBreakType = if (settings.cyclesPerLongBreak > 0 && (nextCycle + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                state.accumulatedActiveMs = 0L
                state.restEndsAtMs = null
                state.preBreakWarned = false
                state.handoffNotice = null
                state.phaseChangedAtMs = now
                if (screenInteractive) {
                    state.phase = "ACTIVE"
                    state.activeSegmentStartMs = now
                    state.lastActiveAtMs = now
                } else {
                    state.phase = "IDLE"
                    state.activeSegmentStartMs = null
                }
                state.updatedAtMs = now
                lastRestCompletedAtMs = now
                bubbleDismissedForCycle = false
                bubbleOverlay?.dismiss()
                cancelPreWarnAndBreakNotifs()
                if (screenInteractive) {
                    playChimeAsync("rest_complete")
                    vibrateRestComplete()
                }
                sendUdpPacketAsync("action", action = "complete_rest")
            }
            return
        }

        // 2. 推迟到期 -> 进入远眺或提醒
        if (state.phase == "SNOOZED") {
            val until = state.snoozeUntilMs ?: now
            if (now >= until) {
                state.snoozeUntilMs = null
                triggerBreakLocked(now)
            }
            return
        }

        // 3. 活跃用眼中：检查 T-15s 预告与到点自动进入远眺
        if (state.phase == "ACTIVE") {
            val eff = state.effectiveActiveMs(now)
            val remainingMs = workMs - eff

            if (remainingMs <= 0L) {
                if (isInDnd(now)) {
                    state.accumulatedActiveMs = 0L
                    state.activeSegmentStartMs = now
                    state.preBreakWarned = false
                    state.updatedAtMs = now
                } else {
                    triggerBreakLocked(now)
                }
                return
            }

            if (settings.preBreakWarnSec > 0 && !state.preBreakWarned && !isInDnd(now)) {
                if (remainingMs <= settings.preBreakWarnSec * 1000L) {
                    state.preBreakWarned = true
                    state.updatedAtMs = now
                    bubbleDismissedForCycle = false
                    val secLeft = max(1, ((remainingMs + 999L) / 1000L).toInt())
                    playChimeAsync("pre_break")
                    // 优先以悬浮气泡形式显示；未授权悬浮窗权限时自动回退为通知栏预告
                    val shownBubble = screenInteractive && (bubbleOverlay?.showOrUpdate("warn", secLeft) == true)
                    if (!shownBubble) {
                        firePreWarnNotification(secLeft)
                    }
                }
            }
        }
    }

    private fun triggerBreakLocked(now: Long) {
        val isLong = settings.cyclesPerLongBreak > 0 && (state.cycleCount + 1) % settings.cyclesPerLongBreak == 0
        state.currentBreakType = if (isLong) "long" else "short"
        state.accumulatedActiveMs = 0L
        state.activeSegmentStartMs = null
        state.preBreakWarned = false
        state.handoffNotice = null
        state.phaseChangedAtMs = now
        state.updatedAtMs = now

        cancelNotification(NOTIF_PRE_WARN_ID)

        if (settings.autoStartRest) {
            val durSec = if (isLong) settings.longBreakSec else settings.shortBreakSec
            state.phase = "RESTING"
            state.restEndsAtMs = now + durSec * 1000L
            bubbleDismissedForCycle = false
            playChimeAsync("rest_start")
            vibrateRestStart()
            val shownBubble = screenInteractive && (bubbleOverlay?.showOrUpdate("resting", durSec) == true)
            if (!shownBubble) {
                fireAutoRestStartedNotification(durSec, isLong)
            }
            sendUdpPacketAsync("action", action = "start_rest")
        } else {
            state.phase = "BREAK_DUE"
            bubbleOverlay?.dismiss()
            playChimeAsync("rest_start")
            vibrateRestStart()
            fireBreakDueNotification(isLong)
        }
    }

    private fun handleAction(
        action: String,
        snoozeSec: Int?,
        broadcastUdp: Boolean,
        overrideBreakType: String? = null,
        overrideRestRemainMs: Long? = null,
        overrideCycleCount: Int? = null,
        overridePhaseChangedAtMs: Long? = null,
    ) {
        val now = System.currentTimeMillis()
        synchronized(stateLock) {
            val effectivePhaseTs = max(now, overridePhaseChangedAtMs ?: now)
            when (action) {
                "start_rest" -> {
                    val syncedCycle = overrideCycleCount ?: state.cycleCount
                    val breakType = when (overrideBreakType) {
                        "long", "short" -> overrideBreakType
                        else -> if (state.phase == "BREAK_DUE") state.currentBreakType
                        else if (settings.cyclesPerLongBreak > 0 && (syncedCycle + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                    }
                    val durMs = if (overrideRestRemainMs != null && overrideRestRemainMs > 2_000L) {
                        overrideRestRemainMs
                    } else {
                        (if (breakType == "long") settings.longBreakSec else settings.shortBreakSec) * 1000L
                    }
                    state.phase = "RESTING"
                    state.cycleCount = syncedCycle
                    state.currentBreakType = breakType
                    state.accumulatedActiveMs = 0L
                    state.activeSegmentStartMs = null
                    state.snoozeUntilMs = null
                    state.restEndsAtMs = now + durMs
                    state.preBreakWarned = false
                    state.handoffNotice = if (!broadcastUdp && state.peer != null) "已与 ${state.peer!!.deviceName} 同步远眺" else null
                    state.phaseChangedAtMs = effectivePhaseTs
                    bubbleDismissedForCycle = false
                    cancelPreWarnAndBreakNotifs()
                    if (!broadcastUdp && screenInteractive) {
                        playChimeAsync("rest_start")
                        vibrateRestStart()
                    }
                }
                "complete_rest" -> {
                    val wasResting = state.phase == "RESTING"
                    val nextCycle = overrideCycleCount ?: (if (state.currentBreakType == "long") 0 else state.cycleCount + 1)
                    state.cycleCount = nextCycle
                    state.currentBreakType = if (settings.cyclesPerLongBreak > 0 && (nextCycle + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                    state.accumulatedActiveMs = 0L
                    state.restEndsAtMs = null
                    state.snoozeUntilMs = null
                    state.preBreakWarned = false
                    state.handoffNotice = null
                    state.phaseChangedAtMs = effectivePhaseTs
                    lastRestCompletedAtMs = now
                    bubbleDismissedForCycle = false
                    bubbleOverlay?.dismiss()
                    if (screenInteractive) {
                        state.phase = "ACTIVE"
                        state.activeSegmentStartMs = now
                        state.lastActiveAtMs = now
                        if (!broadcastUdp && wasResting) {
                            playChimeAsync("rest_complete")
                            vibrateRestComplete()
                        }
                    } else {
                        state.phase = "IDLE"
                        state.activeSegmentStartMs = null
                    }
                    cancelPreWarnAndBreakNotifs()
                }
                "snooze" -> {
                    val sec = (snoozeSec ?: 300).coerceIn(30, 1800)
                    state.phase = "SNOOZED"
                    state.activeSegmentStartMs = null
                    state.restEndsAtMs = null
                    state.snoozeUntilMs = now + sec * 1000L
                    state.preBreakWarned = false
                    state.phaseChangedAtMs = effectivePhaseTs
                    bubbleDismissedForCycle = false
                    bubbleOverlay?.dismiss()
                    cancelPreWarnAndBreakNotifs()
                }
                "skip", "reset" -> {
                    state.accumulatedActiveMs = 0L
                    state.restEndsAtMs = null
                    state.snoozeUntilMs = null
                    state.preBreakWarned = false
                    state.handoffNotice = null
                    state.phaseChangedAtMs = effectivePhaseTs
                    bubbleDismissedForCycle = false
                    bubbleOverlay?.dismiss()
                    if (action == "reset") {
                        state.cycleCount = 0
                    } else if (overrideCycleCount != null) {
                        state.cycleCount = overrideCycleCount
                    }
                    state.currentBreakType = if (settings.cyclesPerLongBreak > 0 && (state.cycleCount + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                    if (screenInteractive) {
                        state.phase = "ACTIVE"
                        state.activeSegmentStartMs = now
                        state.lastActiveAtMs = now
                    } else {
                        state.phase = "IDLE"
                        state.activeSegmentStartMs = null
                    }
                    cancelPreWarnAndBreakNotifs()
                }
                "pause" -> {
                    if (state.phase == "ACTIVE" && state.activeSegmentStartMs != null) {
                        state.accumulatedActiveMs += max(0L, now - state.activeSegmentStartMs!!)
                    }
                    state.activeSegmentStartMs = null
                    state.restEndsAtMs = null
                    state.snoozeUntilMs = null
                    state.preBreakWarned = false
                    state.phase = "PAUSED"
                    state.phaseChangedAtMs = effectivePhaseTs
                    bubbleOverlay?.dismiss()
                    cancelPreWarnAndBreakNotifs()
                }
                "resume" -> {
                    if (state.phase == "PAUSED") {
                        state.phaseChangedAtMs = effectivePhaseTs
                        if (screenInteractive) {
                            state.phase = "ACTIVE"
                            state.activeSegmentStartMs = now
                            state.lastActiveAtMs = now
                        } else {
                            state.phase = "IDLE"
                        }
                    }
                }
            }
            state.updatedAtMs = now
        }

        persistAndBroadcast(forceNotif = true)
        if (broadcastUdp) {
            sendUdpPacketAsync("action", action = action, snoozeSec = snoozeSec)
        }
    }

    // ==================== 零配置 UDP 局域网接力（Port 3848，物理 Wi-Fi 直连绕过 VPN/Clash） ====================

    private fun registerWifiMonitor() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val existingWifi = findPhysicalWifiNetwork(cm)
            if (existingWifi != null) {
                wifiNetwork = existingWifi
                isOnWifi = true
                startUdpRelay()
            }

            // 专门监听物理 TRANSPORT_WIFI 网络：即使手机常开 Clash/VPN 代理，依然能准确拿到真实 Wi-Fi Network！
            val request = NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .build()

            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val caps = cm.getNetworkCapabilities(network)
                    if (caps?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true) return
                    val changedNet = wifiNetwork != network || !isOnWifi
                    wifiNetwork = network
                    isOnWifi = true
                    if (changedNet) {
                        stopUdpRelay()
                        startUdpRelay()
                        sendUdpPacketAsync("beacon")
                    }
                    updateMulticastLock()
                }

                override fun onLost(network: Network) {
                    if (wifiNetwork == network) {
                        val fallback = findPhysicalWifiNetwork(cm)
                        wifiNetwork = fallback
                        isOnWifi = fallback != null
                        if (!isOnWifi) {
                            stopUdpRelay()
                        } else {
                            stopUdpRelay()
                            startUdpRelay()
                        }
                        updateMulticastLock()
                    }
                }
            }
            networkCallback = cb
            cm.registerNetworkCallback(request, cb)
        } catch (_: Exception) {
        }
    }

    private fun unregisterWifiMonitor() {
        try {
            val cb = networkCallback ?: return
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.unregisterNetworkCallback(cb)
        } catch (_: Exception) {
        } finally {
            networkCallback = null
            wifiNetwork = null
        }
    }

    @Suppress("DEPRECATION")
    private fun findPhysicalWifiNetwork(cm: ConnectivityManager): Network? {
        return try {
            for (net in cm.allNetworks) {
                val caps = cm.getNetworkCapabilities(net) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
                    !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                ) {
                    return net
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun updateMulticastLock() {
        if (isOnWifi && screenInteractive) {
            acquireMulticastLock()
        } else {
            releaseMulticastLock()
        }
    }

    private fun acquireMulticastLock() {
        try {
            if (multicastLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                multicastLock = wm.createMulticastLock("AntiEyeUdpRelay").apply {
                    setReferenceCounted(false)
                }
            }
            if (multicastLock?.isHeld == false) {
                multicastLock?.acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseMulticastLock() {
        try {
            if (multicastLock?.isHeld == true) {
                multicastLock?.release()
            }
        } catch (_: Exception) {
        }
    }

    private fun bindSocketToWifi(sock: DatagramSocket) {
        try {
            wifiNetwork?.bindSocket(sock)
        } catch (_: Exception) {
            // 部分 ROM 限制时回退默认路由，仍保留单播与子网广播
        }
    }

    private fun startUdpRelay() {
        if (udpRunning) return
        udpRunning = true
        updateMulticastLock()
        val t = Thread {
            var sock: DatagramSocket? = null
            try {
                sock = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                }
                // 关键：将 UDP 套接字绑定到物理 Wi-Fi 网络，彻底绕过 Android Clash/VPN TUN 虚拟网卡！
                bindSocketToWifi(sock)
                sock.bind(InetSocketAddress(UDP_PORT))
                udpSocket = sock
                val buf = ByteArray(2048)
                while (udpRunning && !Thread.currentThread().isInterrupted) {
                    val packet = DatagramPacket(buf, buf.size)
                    sock.receive(packet)
                    val text = String(packet.data, 0, packet.length, Charsets.UTF_8)
                    handleIncomingUdp(text, packet.address)
                }
            } catch (_: Exception) {
                // 静默退出（Wi-Fi 断开或服务停止）
            } finally {
                try {
                    sock?.close()
                } catch (_: Exception) {
                }
                if (udpSocket === sock) udpSocket = null
                udpRunning = false
            }
        }.apply {
            name = "FarLook-UDP-Relay"
            isDaemon = true
        }
        udpThread = t
        t.start()
    }

    private fun stopUdpRelay() {
        udpRunning = false
        try {
            udpSocket?.close()
        } catch (_: Exception) {
        }
        udpSocket = null
        udpThread?.interrupt()
        udpThread = null
        releaseMulticastLock()
    }

    private fun handleIncomingUdp(raw: String, senderAddress: InetAddress?) {
        try {
            val pkt = JSONObject(raw)
            if (pkt.optInt("v", 0) != 2) return
            val remoteId = pkt.optString("deviceId", "")
            if (remoteId.isBlank() || remoteId == deviceId) return
            val senderHost = senderAddress?.hostAddress
            if (senderAddress is Inet4Address && !senderAddress.isLoopbackAddress && senderHost != null && !isVirtualOrNonLanIp(senderHost)) {
                if (lastPeerIp?.hostAddress != senderHost) {
                    lastPeerIp = senderAddress
                    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putString(KEY_LAST_PEER_IP, senderHost)
                        .apply()
                }
            }

            val type = pkt.optString("type", "")
            val remoteName = pkt.optString("deviceName", "电脑端")
            val remotePlatform = pkt.optString("platform", "windows")
            val remoteActive = pkt.optBoolean("active", false)
            val remotePhase = pkt.optString("phase", "ACTIVE")
            val remoteElapsed = pkt.optLong("elapsedMs", 0L).coerceAtLeast(0L)
            val remoteRestRemain = pkt.optLong("restRemainingMs", 0L).coerceAtLeast(0L)
            val remoteSnoozeRemain = pkt.optLong("snoozeRemainingMs", 0L).coerceAtLeast(0L)
            val remoteCycleCount = if (pkt.has("cycleCount") && !pkt.isNull("cycleCount")) pkt.optInt("cycleCount", -1).takeIf { it >= 0 } else null
            val remoteBreakType = pkt.optString("breakType", "").takeIf { it == "short" || it == "long" }
            val remoteTs = pkt.optLong("ts", 0L)
            val now = System.currentTimeMillis()
            val clocksClose = remoteTs > 0L && kotlin.math.abs(remoteTs - now) < 120_000L
            val remotePhaseTs = if (clocksClose && pkt.has("phaseChangedAtMs")) pkt.optLong("phaseChangedAtMs", 0L) else 0L
            val remoteInGame = pkt.optBoolean("inGame", false)
            val remoteGameName = if (pkt.isNull("gameName")) null else pkt.optString("gameName").takeIf { it.isNotBlank() }

            // 首次握手或超过 60 秒重新发现对端时，立刻回发一次心跳让电脑端秒级识别本机 IP
            val shouldReplyHandshake = (remoteId != lastHandshakePeerId) || (now - lastHandshakeMs > 60_000L)
            if (shouldReplyHandshake) {
                lastHandshakePeerId = remoteId
                lastHandshakeMs = now
                sendUdpPacketAsync("beacon")
            }

            if (type == "action") {
                val action = pkt.optString("action", "")
                val snooze = if (pkt.has("snoozeSec")) pkt.optInt("snoozeSec", 300) else null
                if (action.isNotBlank()) {
                    val skipDup = synchronized(stateLock) {
                        action == "start_rest" &&
                            ((state.phase == "RESTING" && (remoteBreakType == null || remoteBreakType == state.currentBreakType)) ||
                                (now - lastRestCompletedAtMs) < 6_000L)
                    }
                    if (!skipDup) {
                        mainHandler.post {
                            handleAction(
                                action = action,
                                snoozeSec = snooze,
                                broadcastUdp = false,
                                overrideBreakType = remoteBreakType,
                                overrideRestRemainMs = remoteRestRemain.takeIf { it > 2_000L },
                                overrideCycleCount = remoteCycleCount,
                                overridePhaseChangedAtMs = remotePhaseTs.takeIf { it > 0L },
                            )
                        }
                    }
                }
                return
            }

            var changed = false
            synchronized(stateLock) {
                val prevPeerId = state.peer?.deviceId
                state.peer = PeerData(
                    deviceId = remoteId,
                    deviceName = remoteName,
                    platform = remotePlatform,
                    active = remoteActive,
                    inGame = remoteInGame,
                    gameName = remoteGameName,
                    lastSeenMs = now,
                    lastActiveMs = if (remoteActive) now else (state.peer?.lastActiveMs ?: now),
                    elapsedMs = remoteElapsed,
                )
                if (prevPeerId != remoteId) changed = true

                if (type == "settings") {
                    val remoteSettings = pkt.optJSONObject("settings")
                    if (remoteSettings != null) {
                        val remoteUpdated = remoteSettings.optLong("updatedAtMs", 0L)
                        if (remoteUpdated >= settings.updatedAtMs) {
                            settings = settings.applyPatch(remoteSettings, max(now, remoteUpdated))
                            persistSettings()
                            changed = true
                        }
                    }
                } else if (type == "beacon" || type == "idle") {
                    val localPhaseTs = state.phaseChangedAtMs
                    val remoteHasNewerPhase = remotePhaseTs > localPhaseTs + 1_500L
                    val workMs = settings.workDurationSec * 1000L
                    val syncedCycle = remoteCycleCount ?: state.cycleCount

                    // 1. 权威阶段时间戳兜底：即使 action 丢包，下一次 4 秒心跳也会强制对齐两端阶段！
                    if (remoteHasNewerPhase && (remotePhase == "ACTIVE" || remotePhase == "IDLE") &&
                        (state.phase == "RESTING" || state.phase == "BREAK_DUE" || state.phase == "SNOOZED")
                    ) {
                        val wasResting = state.phase == "RESTING"
                        val clamped = min(remoteElapsed, max(0L, workMs - 2_000L))
                        state.cycleCount = syncedCycle
                        state.currentBreakType = if (settings.cyclesPerLongBreak > 0 && (syncedCycle + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                        state.accumulatedActiveMs = clamped
                        state.restEndsAtMs = null
                        state.snoozeUntilMs = null
                        state.preBreakWarned = false
                        state.phaseChangedAtMs = remotePhaseTs
                        state.handoffNotice = "已与 $remoteName 同步结束休息"
                        lastRestCompletedAtMs = now
                        if (screenInteractive) {
                            state.phase = "ACTIVE"
                            state.activeSegmentStartMs = now
                            state.lastActiveAtMs = now
                            if (wasResting) {
                                playChimeAsync("rest_complete")
                                vibrateRestComplete()
                            }
                        } else {
                            state.phase = "IDLE"
                            state.activeSegmentStartMs = null
                        }
                        state.updatedAtMs = now
                        mainHandler.post {
                            bubbleOverlay?.dismiss()
                            cancelPreWarnAndBreakNotifs()
                        }
                        changed = true
                    } else if (remoteHasNewerPhase && remotePhase == "PAUSED" && state.phase != "PAUSED") {
                        state.phase = "PAUSED"
                        state.cycleCount = syncedCycle
                        state.activeSegmentStartMs = null
                        state.restEndsAtMs = null
                        state.snoozeUntilMs = null
                        state.preBreakWarned = false
                        state.phaseChangedAtMs = remotePhaseTs
                        state.handoffNotice = "已与 $remoteName 同步暂停"
                        state.updatedAtMs = now
                        mainHandler.post {
                            bubbleOverlay?.dismiss()
                            cancelPreWarnAndBreakNotifs()
                        }
                        changed = true
                    } else if (remotePhase == "RESTING" && remoteRestRemain > 2_000L && state.phase != "PAUSED" &&
                        (now - lastRestCompletedAtMs) >= 6_000L &&
                        (state.phase != "RESTING" ||
                            (remoteHasNewerPhase &&
                                ((remoteBreakType != null && remoteBreakType != state.currentBreakType) ||
                                    (state.restEndsAtMs != null && kotlin.math.abs((state.restEndsAtMs!! - now) - remoteRestRemain) > 10_000L))))
                    ) {
                        val wasResting = state.phase == "RESTING"
                        val breakType = remoteBreakType
                            ?: if (settings.cyclesPerLongBreak > 0 && (syncedCycle + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                        state.phase = "RESTING"
                        state.cycleCount = syncedCycle
                        state.currentBreakType = breakType
                        state.accumulatedActiveMs = 0L
                        state.activeSegmentStartMs = null
                        state.snoozeUntilMs = null
                        state.restEndsAtMs = now + remoteRestRemain
                        state.preBreakWarned = false
                        state.handoffNotice = "已与 $remoteName 同步远眺"
                        state.phaseChangedAtMs = max(localPhaseTs, if (remotePhaseTs > 0L) remotePhaseTs else now)
                        state.updatedAtMs = now
                        if (!wasResting && screenInteractive) {
                            playChimeAsync("rest_start")
                            vibrateRestStart()
                        }
                        changed = true
                    } else if (remotePhase == "SNOOZED" && remoteSnoozeRemain > 5_000L && state.phase != "SNOOZED" && state.phase != "PAUSED") {
                        state.phase = "SNOOZED"
                        state.cycleCount = syncedCycle
                        state.activeSegmentStartMs = null
                        state.restEndsAtMs = null
                        state.snoozeUntilMs = now + remoteSnoozeRemain
                        state.preBreakWarned = false
                        state.handoffNotice = "已与 $remoteName 同步推迟"
                        state.phaseChangedAtMs = max(localPhaseTs, if (remotePhaseTs > 0L) remotePhaseTs else now)
                        state.updatedAtMs = now
                        changed = true
                    } else if (state.phase == "ACTIVE" || state.phase == "IDLE") {
                        // 若对端刚完成休息开启了新一轮，本机还停留在旧轮次高进度 -> 立刻对齐新轮次！
                        val localEff = state.effectiveActiveMs(now)
                        if (remoteHasNewerPhase && remoteElapsed < 20_000L && localEff > 60_000L) {
                            state.cycleCount = syncedCycle
                            state.currentBreakType = if (settings.cyclesPerLongBreak > 0 && (syncedCycle + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                            state.accumulatedActiveMs = remoteElapsed
                            if (state.phase == "ACTIVE") state.activeSegmentStartMs = now
                            state.lastActiveAtMs = now
                            state.preBreakWarned = false
                            state.phaseChangedAtMs = remotePhaseTs
                            state.handoffNotice = "已与 $remoteName 同步新一轮计时"
                            state.updatedAtMs = now
                            changed = true
                        } else {
                            // 同步轮次（杜绝一端短休 20s、另一端长休 5m）
                            if (remoteCycleCount != null && remoteCycleCount != state.cycleCount &&
                                (remotePhaseTs >= localPhaseTs || remoteCycleCount > state.cycleCount)
                            ) {
                                state.cycleCount = remoteCycleCount
                                state.currentBreakType = if (settings.cyclesPerLongBreak > 0 && (remoteCycleCount + 1) % settings.cyclesPerLongBreak == 0) "long" else "short"
                                changed = true
                            }
                            // 2 秒精准收敛：对端用眼时长领先 >= 2 秒即立刻对齐
                            val cappedRemote = min(remoteElapsed, max(0L, workMs - 2_000L))
                            if (cappedRemote > localEff + 2_000L) {
                                state.accumulatedActiveMs = cappedRemote
                                if (state.phase == "ACTIVE") {
                                    state.activeSegmentStartMs = now
                                }
                                state.lastActiveAtMs = now
                                state.handoffNotice = "已与 $remoteName 同步计时"
                                state.updatedAtMs = now
                                changed = true
                            }
                        }
                    }
                }
            }

            if (changed) {
                mainHandler.post { persistAndBroadcast(forceNotif = true) }
            }
        } catch (_: Exception) {
        }
    }

    private fun sendUdpPacketAsync(type: String, action: String? = null, snoozeSec: Int? = null) {
        if (!isOnWifi && manualPeerIp.isBlank()) return
        val payload = synchronized(stateLock) {
            val now = System.currentTimeMillis()
            JSONObject().apply {
                put("v", 2)
                put("type", type)
                put("deviceId", deviceId)
                put("deviceName", deviceName)
                put("platform", "android")
                put("active", screenInteractive && state.phase == "ACTIVE")
                put("phase", state.phase)
                put("elapsedMs", state.effectiveActiveMs(now))
                put("cycleCount", state.cycleCount)
                put("breakType", state.currentBreakType)
                put("phaseChangedAtMs", state.phaseChangedAtMs)
                if (state.phase == "RESTING" && state.restEndsAtMs != null) {
                    put("restRemainingMs", max(0L, state.restEndsAtMs!! - now))
                }
                if (state.phase == "SNOOZED" && state.snoozeUntilMs != null) {
                    put("snoozeRemainingMs", max(0L, state.snoozeUntilMs!! - now))
                }
                put("inGame", false)
                put("gameName", JSONObject.NULL)
                if (action != null) put("action", action)
                if (snoozeSec != null) put("snoozeSec", snoozeSec)
                if (type == "settings") put("settings", settings.toJson())
                put("ts", now)
            }.toString()
        }

        val sendOnce = Runnable {
            try {
                val data = payload.toByteArray(Charsets.UTF_8)
                val targets = LinkedHashSet<InetAddress>(getBroadcastAddresses())
                lastPeerIp?.let { targets.add(it) }
                if (manualPeerIp.isNotBlank()) {
                    try {
                        targets.add(InetAddress.getByName(manualPeerIp))
                    } catch (_: Exception) {
                    }
                }
                val sock = udpSocket
                if (sock != null && !sock.isClosed) {
                    for (addr in targets) {
                        try {
                            sock.send(DatagramPacket(data, data.size, addr, UDP_PORT))
                        } catch (_: Exception) {
                        }
                    }
                } else {
                    DatagramSocket().use { tmp ->
                        tmp.broadcast = true
                        bindSocketToWifi(tmp)
                        for (addr in targets) {
                            try {
                                tmp.send(DatagramPacket(data, data.size, addr, UDP_PORT))
                            } catch (_: Exception) {
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }

        ioExecutor.execute(sendOnce)
        if (type == "action" || type == "settings") {
            mainHandler.postDelayed({ ioExecutor.execute(sendOnce) }, 350L)
        }
    }

    private fun getBroadcastAddresses(): List<InetAddress> {
        val result = LinkedHashSet<InetAddress>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces != null && ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback || isVirtualInterfaceName(iface.name)) continue
                for (ia in iface.interfaceAddresses) {
                    val localAddr = ia.address
                    val bcast = ia.broadcast
                    if (localAddr is Inet4Address && bcast is Inet4Address) {
                        val host = localAddr.hostAddress ?: continue
                        if (!isVirtualOrNonLanIp(host)) {
                            result.add(bcast)
                        }
                    }
                }
            }
        } catch (_: Exception) {
        }
        try {
            result.add(InetAddress.getByName("255.255.255.255"))
        } catch (_: Exception) {
        }
        return result.toList()
    }

    // ==================== 通知与震动 ====================

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_GUARD, "护眼常驻守护", NotificationManager.IMPORTANCE_LOW).apply {
                description = "在通知栏显示实时倒计时并提供快捷远眺/暂停按钮"
                setShowBadge(false)
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_PRE_WARN, "远眺前轻预告", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "开始远眺前 15 秒温和预告，支持直接点推迟"
                enableVibration(false)
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_BREAK, "护眼远眺提醒", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "到达护眼时间时弹出提醒"
                enableVibration(true)
            }
        )
    }

    private fun serviceActionIntent(action: String, reqCode: Int): PendingIntent {
        val intent = Intent(this, EyeGuardService::class.java).setAction(action)
        return PendingIntent.getService(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildGuardNotification(): Notification {
        val now = System.currentTimeMillis()
        val openAppIntent = packageManager.getLaunchIntentForPackage(packageName)
        val contentPi = PendingIntent.getActivity(
            this,
            10,
            openAppIntent ?: Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        var title = "远眺 · 护眼守护中"
        var body = "亮屏自动计时 · 息屏自动休眠"
        var targetLocalMs: Long? = null
        var phaseSnapshot = "IDLE"

        synchronized(stateLock) {
            phaseSnapshot = state.phase
            val peerTag = if (state.peer?.active == true) " · 已接力 ${state.peer!!.deviceName}" else ""
            when (state.phase) {
                "ACTIVE" -> {
                    val nextAt = state.nextBreakAtMs(settings, now) ?: (now + settings.workDurationSec * 1000L)
                    val remSec = max(0L, (nextAt - now + 999L) / 1000L)
                    targetLocalMs = nextAt
                    title = "距离下次远眺 · ${formatMmSs(remSec)}"
                    body = (if (settings.autoStartRest) "到点自动开始远眺" else "到点弹出远眺提醒") + peerTag
                }
                "RESTING" -> {
                    val ends = state.restEndsAtMs ?: (now + settings.shortBreakSec * 1000L)
                    val remSec = max(0L, (ends - now + 999L) / 1000L)
                    targetLocalMs = ends
                    title = "正在远眺放松 · 剩 ${remSec}s"
                    body = "请抬头望向 6 米外，结束后将轻震提醒"
                }
                "SNOOZED" -> {
                    val until = state.snoozeUntilMs ?: (now + 300_000L)
                    val remSec = max(0L, (until - now + 999L) / 1000L)
                    targetLocalMs = until
                    title = "已推迟远眺 · 剩 ${formatMmSs(remSec)}"
                    body = "稍后将再次为你开启护眼远眺"
                }
                "BREAK_DUE" -> {
                    title = "护眼远眺时间到！"
                    body = "点击下方「立即远眺」放松 20 秒"
                }
                "PAUSED" -> {
                    title = "护眼守护已暂停"
                    body = "点击下方「恢复守护」继续计时"
                }
                else -> {
                    title = "远眺 · 待机守护中"
                    body = "亮屏后自动继续护眼计时$peerTag"
                }
            }
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_GUARD)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentIntent(contentPi)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)

        if (targetLocalMs != null && targetLocalMs!! > now + 1000L) {
            builder.setWhen(targetLocalMs!!)
            builder.setShowWhen(true)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                builder.setUsesChronometer(true)
                builder.setChronometerCountDown(true)
            }
        } else {
            builder.setShowWhen(false)
        }

        // 常驻通知栏直接提供快捷操作按钮，几乎不用打开 App
        when (phaseSnapshot) {
            "RESTING" -> {
                builder.addAction(0, "完成远眺", serviceActionIntent(ACTION_NOTIF_COMPLETE_REST, 101))
                builder.addAction(0, "推迟 5m", serviceActionIntent(ACTION_NOTIF_SNOOZE, 102))
            }
            "PAUSED" -> {
                builder.addAction(0, "恢复守护", serviceActionIntent(ACTION_NOTIF_TOGGLE_PAUSE, 103))
                builder.addAction(0, "立即远眺", serviceActionIntent(ACTION_NOTIF_START_REST, 104))
            }
            else -> {
                builder.addAction(0, "立即远眺", serviceActionIntent(ACTION_NOTIF_START_REST, 105))
                builder.addAction(0, "暂停", serviceActionIntent(ACTION_NOTIF_TOGGLE_PAUSE, 106))
            }
        }

        lastNotifUpdateMs = now
        lastNotifPhase = phaseSnapshot
        return builder.build()
    }

    private fun updateGuardNotification() {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIF_GUARD_ID, buildGuardNotification())
        } catch (_: Exception) {
        }
    }

    private fun firePreWarnNotification(remainSec: Int) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val notif = NotificationCompat.Builder(this, CHANNEL_PRE_WARN)
                .setContentTitle("${remainSec} 秒后开始护眼远眺")
                .setContentText("若正在忙，可直接点击下方按钮推迟 5 分钟")
                .setSmallIcon(android.R.drawable.ic_menu_view)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setTimeoutAfter((remainSec + 3) * 1000L)
                .addAction(0, "推迟 5 分钟", serviceActionIntent(ACTION_NOTIF_SNOOZE, 201))
                .build()
            nm.notify(NOTIF_PRE_WARN_ID, notif)
        } catch (_: Exception) {
        }
    }

    private fun fireAutoRestStartedNotification(durSec: Int, isLong: Boolean) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val title = if (isLong) "已自动开始长休（${durSec / 60} 分钟）" else "已自动开始远眺（${durSec} 秒）"
            val notif = NotificationCompat.Builder(this, CHANNEL_BREAK)
                .setContentTitle(title)
                .setContentText("无需点击，抬头看看远处吧 · 结束将轻震两下提醒")
                .setSmallIcon(android.R.drawable.ic_menu_view)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setTimeoutAfter(durSec * 1000L)
                .addAction(0, "推迟 5 分钟", serviceActionIntent(ACTION_NOTIF_SNOOZE, 202))
                .build()
            nm.notify(NOTIF_BREAK_ID, notif)
        } catch (_: Exception) {
        }
    }

    private fun fireBreakDueNotification(isLong: Boolean) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val title = if (isLong) "该进行一次长休啦！" else "20-20-20 护眼时间到！"
            val notif = NotificationCompat.Builder(this, CHANNEL_BREAK)
                .setContentTitle(title)
                .setContentText("抬头向 6 米外远眺 20 秒，让睫状肌彻底放松")
                .setSmallIcon(android.R.drawable.ic_menu_view)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .addAction(0, "立即远眺", serviceActionIntent(ACTION_NOTIF_START_REST, 203))
                .addAction(0, "推迟 5 分钟", serviceActionIntent(ACTION_NOTIF_SNOOZE, 204))
                .build()
            nm.notify(NOTIF_BREAK_ID, notif)
        } catch (_: Exception) {
        }
    }

    private fun cancelPreWarnAndBreakNotifs() {
        cancelNotification(NOTIF_PRE_WARN_ID)
        cancelNotification(NOTIF_BREAK_ID)
    }

    private fun cancelNotification(id: Int) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(id)
        } catch (_: Exception) {
        }
    }

    private fun syncBubbleOverlayLocked(now: Long) {
        val overlay = bubbleOverlay ?: return
        if (!screenInteractive) {
            if (overlay.isShowing()) overlay.dismiss()
            return
        }

        // 设置页预览气泡（8 秒后自动消失）
        if (previewBubbleEndsAtMs > now) {
            val sec = max(1, ((previewBubbleEndsAtMs - now + 999L) / 1000L).toInt())
            overlay.showOrUpdate("preview", sec)
            return
        } else if (previewBubbleEndsAtMs > 0L) {
            previewBubbleEndsAtMs = 0L
            if (overlay.isShowing()) overlay.dismiss()
        }

        if (bubbleDismissedForCycle) {
            if (overlay.isShowing()) overlay.dismiss()
            return
        }

        when {
            state.phase == "ACTIVE" && state.preBreakWarned && settings.preBreakWarnSec > 0 -> {
                val nextAt = state.nextBreakAtMs(settings, now) ?: now
                val sec = max(1, ((nextAt - now + 999L) / 1000L).toInt())
                overlay.showOrUpdate("warn", sec)
            }
            state.phase == "RESTING" && settings.autoStartRest -> {
                val ends = state.restEndsAtMs ?: now
                val sec = max(1, ((ends - now + 999L) / 1000L).toInt())
                overlay.showOrUpdate("resting", sec)
            }
            else -> {
                if (overlay.isShowing()) overlay.dismiss()
            }
        }
    }

    /**
     * 原生 AudioTrack 合成柔和风铃提示音（零外部音频文件，熄屏/切后台均稳定发声）
     */
    private fun playChimeAsync(kind: String, force: Boolean = false) {
        if (!force && !settings.soundEnabled) return
        Thread {
            try {
                if (!force) {
                    val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                    if (am.ringerMode != AudioManager.RINGER_MODE_NORMAL) return@Thread
                }

                val sampleRate = 22050
                data class Note(val freq: Double, val startSec: Double, val durSec: Double, val amp: Double)

                val notes = when (kind) {
                    "pre_break" -> listOf(Note(783.99, 0.0, 0.52, 0.36))
                    "rest_complete" -> listOf(
                        Note(659.25, 0.0, 0.60, 0.36),
                        Note(880.0, 0.16, 0.80, 0.38),
                    )
                    else -> listOf(
                        Note(523.25, 0.0, 0.70, 0.36),
                        Note(659.25, 0.14, 0.75, 0.36),
                        Note(783.99, 0.28, 0.90, 0.38),
                    )
                }

                val totalSec = notes.maxOf { it.startSec + it.durSec } + 0.05
                val numSamples = (sampleRate * totalSec).toInt()
                val pcm = ShortArray(numSamples)

                for (i in 0 until numSamples) {
                    val t = i.toDouble() / sampleRate
                    var v = 0.0
                    for (n in notes) {
                        val dt = t - n.startSec
                        if (dt < 0.0 || dt > n.durSec) continue
                        val attack = min(1.0, dt / 0.025)
                        val decay = kotlin.math.exp(-dt * (4.2 / n.durSec))
                        val env = attack * decay
                        val fund = kotlin.math.sin(2.0 * Math.PI * n.freq * dt)
                        val over = 0.22 * kotlin.math.sin(4.0 * Math.PI * n.freq * dt) * kotlin.math.exp(-dt * 7.0)
                        v += n.amp * env * (fund + over)
                    }
                    val clamped = v.coerceIn(-0.95, 0.95)
                    pcm[i] = (clamped * 32767.0).toInt().toShort()
                }

                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(pcm.size * 2)
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .build()

                track.write(pcm, 0, pcm.size)
                track.play()
                Thread.sleep((totalSec * 1000.0).toLong() + 80L)
                try {
                    track.stop()
                } catch (_: Exception) {
                }
                track.release()
            } catch (_: Exception) {
            }
        }.apply {
            name = "AntiEye-Chime"
            isDaemon = true
        }.start()
    }

    private fun vibrateRestStart() {
        if (!settings.soundEnabled) return
        vibratePattern(longArrayOf(0L, 120L))
    }

    private fun vibrateRestComplete() {
        if (!settings.soundEnabled) return
        // 双轻震动（哒-哒），无需看屏幕即可知道 20 秒远眺已完成
        vibratePattern(longArrayOf(0L, 130L, 100L, 130L))
    }

    @Suppress("DEPRECATION")
    private fun vibratePattern(timings: LongArray) {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator
            } else {
                getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            if (!vibrator.hasVibrator()) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(timings, -1))
            } else {
                vibrator.vibrate(timings, -1)
            }
        } catch (_: Exception) {
        }
    }

    // ==================== 工具与持久化 ====================

    private fun startForegroundSafely(notification: Notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIF_GUARD_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(NOTIF_GUARD_ID, notification)
            }
        } catch (_: Exception) {
        }
    }

    private fun isScreenUnlocked(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val km = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        return pm.isInteractive && !km.isKeyguardLocked
    }

    private fun isInDnd(nowMs: Long): Boolean {
        if (!settings.dndEnabled) return false
        val startMin = parseHhMm(settings.dndStart) ?: return false
        val endMin = parseHhMm(settings.dndEnd) ?: return false
        val cal = Calendar.getInstance().apply { timeInMillis = nowMs }
        val cur = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        return if (startMin <= endMin) {
            cur in startMin until endMin
        } else {
            cur >= startMin || cur < endMin
        }
    }

    private fun parseHhMm(s: String): Int? {
        val parts = s.split(":")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        return h * 60 + m
    }

    private fun formatMmSs(totalSec: Long): String {
        val s = max(0L, totalSec)
        val m = s / 60
        val rem = s % 60
        return String.format("%02d:%02d", m, rem)
    }

    private fun buildSnapshotJson(): JSONObject {
        synchronized(stateLock) {
            val now = System.currentTimeMillis()
            return JSONObject().apply {
                put("state", state.toJson(settings, now))
                put("settings", settings.toJson())
                put("lanSync", JSONObject().apply {
                    put("localIps", JSONArray(getLocalLanIpsStatic()))
                    put("peerIp", lastPeerIp?.hostAddress ?: JSONObject.NULL)
                    put("manualPeerIp", manualPeerIp)
                })
            }
        }
    }

    private fun persistSettings() {
        val raw = synchronized(stateLock) { settings.toJson().toString() }
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SETTINGS_JSON, raw)
            .apply()
    }

    private fun persistState() {
        val raw = synchronized(stateLock) {
            state.toJson(settings, System.currentTimeMillis()).toString()
        }
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_STATE_JSON, raw)
            .apply()
    }

    private fun broadcastSnapshotToUi() {
        try {
            val intent = Intent(ACTION_STATE_UPDATE).apply {
                setPackage(packageName)
                putExtra(EXTRA_SNAPSHOT_JSON, buildSnapshotJson().toString())
            }
            sendBroadcast(intent)
        } catch (_: Exception) {
        }
    }

    private fun persistAndBroadcast(forceNotif: Boolean) {
        persistState()
        if (forceNotif) updateGuardNotification()
        broadcastSnapshotToUi()
    }
}
