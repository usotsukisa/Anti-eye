package com.antieye.app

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
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Anti-Eye Android 原生独立后台守护服务（v1.4 稳定驻留 + 精准通知倒计时版）：
 * 1. 作为手机端唯一的亮屏/息屏状态真值来源（监听 ACTION_USER_PRESENT / ACTION_SCREEN_OFF），
 *    切去刷微信/B站/抖音或划掉 App 卡片绝不会误报空闲归零
 * 2. 通知栏支持 Android 系统原生 Chronometer 实时秒级倒计时 + 15s 精准正文刷新，杜绝时间停滞不准
 * 3. 离线计数与在线快照持久落盘，就算极端情况下进程被系统回收重启也能无缝续接不归零
 * 4. 局域网网络感知省电：离家非 Wi-Fi 自动停掉无效重连切入离线护眼，回家连 Wi-Fi 秒连并补传全部数据
 */
class EyeGuardService : Service() {

    companion object {
        const val PREFS_NAME = "anti_eye_native_prefs"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_SYNC_KEY = "sync_key"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_DEVICE_NAME = "device_name"
        const val KEY_ENABLED = "monitoring_enabled"

        const val KEY_WORK_SEC = "rule_work_sec"
        const val KEY_SHORT_BREAK_SEC = "rule_short_break_sec"
        const val KEY_AUTO_RESET_SEC = "rule_auto_reset_sec"
        const val KEY_DND_ENABLED = "rule_dnd_enabled"
        const val KEY_DND_START = "rule_dnd_start"
        const val KEY_DND_END = "rule_dnd_end"

        // 持久化离线状态，防止服务被系统意外重启后计数归零
        const val KEY_OFF_ACCUM_MS = "off_accum_ms"
        const val KEY_OFF_SEG_START_MS = "off_seg_start_ms"
        const val KEY_OFF_LAST_IDLE_MS = "off_last_idle_ms"
        const val KEY_OFF_SNOOZE_UNTIL_MS = "off_snooze_until_ms"
        const val KEY_OFF_SAVED_AT_MS = "off_saved_at_ms"

        const val CHANNEL_GUARD = "anti_eye_guard_channel"
        const val CHANNEL_BREAK = "anti_eye_break_channel"
        const val NOTIF_GUARD_ID = 3847
        const val NOTIF_BREAK_ID = 3848

        const val ACTION_START = "com.antieye.app.ACTION_START"
        const val ACTION_RECONFIGURE = "com.antieye.app.ACTION_RECONFIGURE"
        const val ACTION_BREAK_REST = "com.antieye.app.ACTION_BREAK_REST"
        const val ACTION_BREAK_SNOOZE = "com.antieye.app.ACTION_BREAK_SNOOZE"
        const val ACTION_BREAK_SKIP = "com.antieye.app.ACTION_BREAK_SKIP"
        const val ACTION_UI_BREAK_ACTION = "com.antieye.app.ACTION_UI_BREAK_ACTION"
        const val EXTRA_ACTION_NAME = "action_name"
        const val EXTRA_SNOOZE_SEC = "snooze_sec"
        const val ACTION_SCREEN_STATE = "com.antieye.app.SCREEN_STATE"
        const val EXTRA_IS_ACTIVE = "isActive"
        const val EXTRA_TIMESTAMP = "timestampMs"

        @Volatile
        private var activeInstance: EyeGuardService? = null

        fun getNativeStateJson(context: Context): JSONObject {
            val svc = activeInstance
            if (svc != null) {
                return svc.buildCurrentStateJson()
            }
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return JSONObject().apply {
                put("isConnected", false)
                put("isScreenActive", true)
                put("workDurationSec", prefs.getInt(KEY_WORK_SEC, 1200))
                put("shortBreakSec", prefs.getInt(KEY_SHORT_BREAK_SEC, 20))
                put("accumulatedMs", prefs.getLong(KEY_OFF_ACCUM_MS, 0L))
                put("segmentStartMs", prefs.getLong(KEY_OFF_SEG_START_MS, 0L))
                put("snoozeUntilMs", prefs.getLong(KEY_OFF_SNOOZE_UNTIL_MS, 0L))
                put("breakDue", false)
                put("phase", "IDLE")
                put("nextBreakAtMs", 0L)
                put("restEndsAtMs", 0L)
                put("clockOffsetMs", 0L)
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private val httpClient = OkHttpClient.Builder()
        .pingInterval(25, TimeUnit.SECONDS)
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private lateinit var offlineStore: OfflineStore
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private var webSocket: WebSocket? = null
    private var isScreenActive = true
    private var isConnected = false
    private var isFlushingOffline = false
    private var reconnectAttempt = 0
    private var isDestroyed = false

    private var serverUrl = ""
    private var syncKey = "my-anti-eye-room"
    private var deviceId = ""
    private var deviceName = "Android 手机"

    // 同步规则
    private var workDurationSec = 1200
    private var shortBreakSec = 20
    private var autoResetIdleSec = 20
    private var dndEnabled = false
    private var dndStart = "23:00"
    private var dndEnd = "07:30"

    // 在线状态缓存（用于通知栏精准动态倒计时，不再冻在初始分钟数）
    private var onlinePhase = "IDLE"
    private var onlineAccumulatedMs = 0L
    private var onlineNextBreakAtMs = 0L
    private var onlineRestEndsAtMs = 0L
    private var onlineSnoozeUntilMs = 0L
    private var onlineInGame = false
    private var onlineDeferredByGame = false
    private var serverClockOffsetMs = 0L // serverTime - localTime

    // 离线独立护眼计时状态
    private var offlineSegmentStartMs = 0L
    private var offlineAccumulatedMs = 0L
    private var offlineLastIdleMs = 0L
    private var offlineSnoozeUntilMs = 0L
    private var offlineBreakDueNotified = false

    private val reconnectRunnable = Runnable { connectWebSocket() }

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            if (!isDestroyed && isScreenActive && isConnected) {
                sendDeviceActive()
            }
            if (!isDestroyed && isScreenActive && isConnected) {
                handler.postDelayed(this, 30_000L)
            }
        }
    }

    // 在线状态通知栏定时刷新（每 15 秒更新正文文本，配合系统 Chronometer 实现精确到秒的实时显示）
    private val onlineNotifTickRunnable = object : Runnable {
        override fun run() {
            if (isDestroyed || !isConnected || !isScreenActive) return
            refreshOnlineNotification()
            handler.postDelayed(this, 15_000L)
        }
    }

    // 外出离线独立护眼滴答（仅亮屏且离线时运行，息屏立刻停止，极低耗电）
    private val offlineTickRunnable = object : Runnable {
        override fun run() {
            if (isDestroyed || isConnected || !isScreenActive) return
            evaluateOfflineEyeStrain()
            persistOfflineProgress()
            handler.postDelayed(this, 15_000L)
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            val now = System.currentTimeMillis()
            when (action) {
                Intent.ACTION_USER_PRESENT, Intent.ACTION_SCREEN_ON -> {
                    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                    if (!pm.isInteractive) return
                    val wasActive = isScreenActive
                    isScreenActive = true
                    broadcastLocalState(true)
                    if (isConnected) {
                        if (!wasActive || action == Intent.ACTION_USER_PRESENT) {
                            sendDeviceActive()
                        }
                        handler.removeCallbacks(heartbeatRunnable)
                        handler.postDelayed(heartbeatRunnable, 30_000L)
                        handler.removeCallbacks(onlineNotifTickRunnable)
                        handler.postDelayed(onlineNotifTickRunnable, 15_000L)
                        refreshOnlineNotification()
                    } else if (!wasActive) {
                        onOfflineScreenUnlocked(now)
                    }
                }
                Intent.ACTION_SCREEN_OFF -> {
                    isScreenActive = false
                    handler.removeCallbacks(heartbeatRunnable)
                    handler.removeCallbacks(onlineNotifTickRunnable)
                    handler.removeCallbacks(offlineTickRunnable)
                    broadcastLocalState(false)
                    if (isConnected) {
                        sendDeviceIdle(now)
                    } else {
                        onOfflineScreenOff(now)
                    }
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        offlineStore = OfflineStore(this)
        createChannels()
        loadConfigFromPrefs()
        restoreOfflineProgress()

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        isScreenActive = pm.isInteractive

        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        ContextCompat.registerReceiver(this, screenReceiver, filter, ContextCompat.RECEIVER_EXPORTED)

        registerNetworkWatcher()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val fgType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        } else {
            0
        }
        ServiceCompat.startForeground(
            this,
            NOTIF_GUARD_ID,
            buildGuardNotification("护眼守护运行中", 0L),
            fgType
        )

        when (intent?.action) {
            ACTION_BREAK_REST -> {
                handleNotificationAction("complete_rest", null)
                cancelBreakNotification()
                return START_STICKY
            }
            ACTION_BREAK_SNOOZE -> {
                handleNotificationAction("snooze", 300)
                cancelBreakNotification()
                return START_STICKY
            }
            ACTION_BREAK_SKIP -> {
                handleNotificationAction("skip", null)
                cancelBreakNotification()
                return START_STICKY
            }
            ACTION_UI_BREAK_ACTION -> {
                val act = intent.getStringExtra(EXTRA_ACTION_NAME) ?: return START_STICKY
                val snooze = if (intent.hasExtra(EXTRA_SNOOZE_SEC)) intent.getIntExtra(EXTRA_SNOOZE_SEC, 300) else null
                handleNotificationAction(act, snooze)
                return START_STICKY
            }
            ACTION_RECONFIGURE -> {
                val prevUrl = serverUrl
                val prevKey = syncKey
                val prevId = deviceId
                val prevName = deviceName
                loadConfigFromPrefs()
                val endpointChanged = prevUrl != serverUrl || prevKey != syncKey || prevId != deviceId || prevName != deviceName
                // 关键修复：每次打开 App 时若配置没变且已在线，绝不强行断开重连，杜绝闪烁与状态丢失
                if (endpointChanged || (webSocket == null && !isConnected)) {
                    reconnectWebSocket()
                } else if (isConnected) {
                    refreshOnlineNotification()
                } else {
                    updateOfflineNotification()
                }
                return START_STICKY
            }
        }

        loadConfigFromPrefs()
        if (webSocket == null && !isConnected) {
            connectWebSocket()
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // 用户从最近任务划掉 App 卡片时，保存进度并保持后台服务存活不归零
        persistOfflineProgress()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isDestroyed = true
        if (activeInstance === this) activeInstance = null
        persistOfflineProgress()
        if (!isConnected && offlineSegmentStartMs > 0L) {
            offlineStore.addSegment(deviceId, offlineSegmentStartMs, System.currentTimeMillis())
            offlineSegmentStartMs = 0L
        }
        handler.removeCallbacksAndMessages(null)
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Exception) {
        }
        unregisterNetworkWatcher()
        webSocket?.close(1000, "Service stopped")
        webSocket = null
        httpClient.dispatcher.executorService.shutdown()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    fun buildCurrentStateJson(): JSONObject {
        return JSONObject().apply {
            put("isConnected", isConnected)
            put("isScreenActive", isScreenActive)
            put("workDurationSec", workDurationSec)
            put("shortBreakSec", shortBreakSec)
            put("accumulatedMs", if (isConnected) onlineAccumulatedMs else offlineAccumulatedMs)
            put("segmentStartMs", offlineSegmentStartMs)
            put("snoozeUntilMs", if (isConnected) onlineSnoozeUntilMs else offlineSnoozeUntilMs)
            put("breakDue", if (isConnected) onlinePhase == "BREAK_DUE" else offlineBreakDueNotified)
            put("phase", if (isConnected) onlinePhase else computeOfflinePhase())
            put("nextBreakAtMs", if (isConnected) onlineNextBreakAtMs else computeOfflineNextBreakAtMs())
            put("restEndsAtMs", if (isConnected) onlineRestEndsAtMs else 0L)
            put("clockOffsetMs", serverClockOffsetMs)
        }
    }

    private fun computeOfflinePhase(): String {
        val now = System.currentTimeMillis()
        if (offlineBreakDueNotified) return "BREAK_DUE"
        if (offlineSnoozeUntilMs > now) return "SNOOZED"
        return if (isScreenActive) "ACTIVE" else "IDLE"
    }

    private fun computeOfflineNextBreakAtMs(): Long {
        val now = System.currentTimeMillis()
        if (offlineSnoozeUntilMs > now) return offlineSnoozeUntilMs
        if (!isScreenActive || offlineSegmentStartMs <= 0L) return 0L
        val elapsed = offlineAccumulatedMs + (now - offlineSegmentStartMs).coerceAtLeast(0L)
        val remain = (workDurationSec * 1000L - elapsed).coerceAtLeast(0L)
        return now + remain
    }

    private fun persistOfflineProgress() {
        val now = System.currentTimeMillis()
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putLong(KEY_OFF_ACCUM_MS, offlineAccumulatedMs)
            .putLong(KEY_OFF_SEG_START_MS, offlineSegmentStartMs)
            .putLong(KEY_OFF_LAST_IDLE_MS, offlineLastIdleMs)
            .putLong(KEY_OFF_SNOOZE_UNTIL_MS, offlineSnoozeUntilMs)
            .putLong(KEY_OFF_SAVED_AT_MS, now)
            .apply()
    }

    private fun restoreOfflineProgress() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedAt = prefs.getLong(KEY_OFF_SAVED_AT_MS, 0L)
        if (savedAt <= 0L) return
        val now = System.currentTimeMillis()
        // 超过 6 小时的陈旧缓存直接忽略
        if (now - savedAt > 6 * 3600_000L) return

        val savedAccum = prefs.getLong(KEY_OFF_ACCUM_MS, 0L)
        val savedStart = prefs.getLong(KEY_OFF_SEG_START_MS, 0L)
        val savedIdle = prefs.getLong(KEY_OFF_LAST_IDLE_MS, 0L)
        val savedSnooze = prefs.getLong(KEY_OFF_SNOOZE_UNTIL_MS, 0L)

        offlineAccumulatedMs = savedAccum
        offlineSegmentStartMs = savedStart
        offlineLastIdleMs = savedIdle
        offlineSnoozeUntilMs = if (savedSnooze > now) savedSnooze else 0L
    }

    private fun loadConfigFromPrefs() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        serverUrl = prefs.getString(KEY_SERVER_URL, "") ?: ""
        syncKey = prefs.getString(KEY_SYNC_KEY, "my-anti-eye-room") ?: "my-anti-eye-room"
        deviceId = prefs.getString(KEY_DEVICE_ID, "") ?: ""
        if (deviceId.isEmpty()) {
            deviceId = "android_${UUID.randomUUID().toString().take(8)}"
            prefs.edit().putString(KEY_DEVICE_ID, deviceId).apply()
        }
        deviceName = prefs.getString(KEY_DEVICE_NAME, Build.MODEL ?: "Android 手机") ?: "Android 手机"

        workDurationSec = prefs.getInt(KEY_WORK_SEC, 1200).coerceIn(60, 7200)
        shortBreakSec = prefs.getInt(KEY_SHORT_BREAK_SEC, 20).coerceIn(5, 600)
        autoResetIdleSec = prefs.getInt(KEY_AUTO_RESET_SEC, 20).coerceIn(10, 600)
        dndEnabled = prefs.getBoolean(KEY_DND_ENABLED, false)
        dndStart = prefs.getString(KEY_DND_START, "23:00") ?: "23:00"
        dndEnd = prefs.getString(KEY_DND_END, "07:30") ?: "07:30"
    }

    private fun saveRulesToPrefs(settingsObj: JSONObject) {
        workDurationSec = settingsObj.optInt("workDurationSec", workDurationSec).coerceIn(60, 7200)
        shortBreakSec = settingsObj.optInt("shortBreakSec", shortBreakSec).coerceIn(5, 600)
        autoResetIdleSec = settingsObj.optInt("autoResetIdleSec", autoResetIdleSec).coerceIn(10, 600)
        dndEnabled = settingsObj.optBoolean("dndEnabled", dndEnabled)
        dndStart = settingsObj.optString("dndStart", dndStart)
        dndEnd = settingsObj.optString("dndEnd", dndEnd)

        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putInt(KEY_WORK_SEC, workDurationSec)
            .putInt(KEY_SHORT_BREAK_SEC, shortBreakSec)
            .putInt(KEY_AUTO_RESET_SEC, autoResetIdleSec)
            .putBoolean(KEY_DND_ENABLED, dndEnabled)
            .putString(KEY_DND_START, dndStart)
            .putString(KEY_DND_END, dndEnd)
            .apply()
    }

    private fun isLanAddress(urlStr: String): Boolean {
        return try {
            val host = URI(urlStr).host?.lowercase() ?: return false
            host.startsWith("192.168.") ||
                host.startsWith("10.") ||
                host.endsWith(".local") ||
                Regex("^172\\.(1[6-9]|2[0-9]|3[0-1])\\.").containsMatchIn(host)
        } catch (_: Exception) {
            false
        }
    }

    private fun isOnWifi(): Boolean {
        val cm = connectivityManager ?: return true
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
    }

    private fun hasAnyInternet(): Boolean {
        val cm = connectivityManager ?: return true
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun registerNetworkWatcher() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            connectivityManager = cm
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    handler.post { onNetworkChanged() }
                }

                override fun onLost(network: Network) {
                    handler.post { onNetworkChanged() }
                }

                override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                    handler.post { onNetworkChanged() }
                }
            }
            networkCallback = cb
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            cm.registerNetworkCallback(req, cb)
        } catch (_: Exception) {
        }
    }

    private fun unregisterNetworkWatcher() {
        try {
            val cb = networkCallback ?: return
            connectivityManager?.unregisterNetworkCallback(cb)
            networkCallback = null
        } catch (_: Exception) {
        }
    }

    private fun onNetworkChanged() {
        if (isDestroyed) return
        buildWsUrl() ?: return
        val needWifi = isLanAddress(serverUrl)

        if (needWifi && !isOnWifi()) {
            handler.removeCallbacks(reconnectRunnable)
            handler.removeCallbacks(onlineNotifTickRunnable)
            if (webSocket != null) {
                webSocket?.close(1000, "Left Wi-Fi")
                webSocket = null
            }
            if (isConnected) {
                isConnected = false
                enterOfflineMode(System.currentTimeMillis())
            } else {
                updateOfflineNotification()
            }
            return
        }

        if (!isConnected && hasAnyInternet() && (!needWifi || isOnWifi())) {
            handler.removeCallbacks(reconnectRunnable)
            reconnectAttempt = 0
            if (webSocket == null) {
                connectWebSocket()
            }
        }
    }

    private fun buildWsUrl(): String? {
        val trimmed = serverUrl.trim().trimEnd('/')
        if (trimmed.isEmpty()) return null
        if (Regex("^https?://(localhost|127\\.0\\.0\\.1)(:\\d+)?$", RegexOption.IGNORE_CASE).matches(trimmed)) {
            return null
        }
        val wsBase = trimmed.replace(Regex("^http", RegexOption.IGNORE_CASE), "ws")
        val encodedKey = URLEncoder.encode(syncKey, "UTF-8")
        return "$wsBase/ws?syncKey=$encodedKey"
    }

    private fun reconnectWebSocket() {
        handler.removeCallbacks(reconnectRunnable)
        handler.removeCallbacks(onlineNotifTickRunnable)
        webSocket?.close(1000, "Reconfigure")
        webSocket = null
        isConnected = false
        reconnectAttempt = 0
        connectWebSocket()
    }

    private fun connectWebSocket() {
        if (isDestroyed) return
        handler.removeCallbacks(reconnectRunnable)

        val wsUrl = buildWsUrl()
        if (wsUrl == null) {
            enterOfflineMode(System.currentTimeMillis())
            return
        }

        if (isLanAddress(serverUrl) && !isOnWifi()) {
            enterOfflineMode(System.currentTimeMillis())
            return
        }

        val request = Request.Builder().url(wsUrl).build()
        webSocket = httpClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                handler.post {
                    isConnected = true
                    reconnectAttempt = 0
                    handler.removeCallbacks(offlineTickRunnable)

                    val now = System.currentTimeMillis()
                    if (offlineSegmentStartMs > 0L) {
                        offlineStore.addSegment(deviceId, offlineSegmentStartMs, now)
                        offlineSegmentStartMs = 0L
                    }
                    offlineAccumulatedMs = 0L
                    offlineBreakDueNotified = false
                    persistOfflineProgress()

                    sendHello()
                    if (isScreenActive) {
                        handler.removeCallbacks(heartbeatRunnable)
                        handler.postDelayed(heartbeatRunnable, 30_000L)
                        handler.removeCallbacks(onlineNotifTickRunnable)
                        handler.postDelayed(onlineNotifTickRunnable, 15_000L)
                    }
                    flushOfflineDataAsync()
                }
            }

            override fun onMessage(ws: WebSocket, text: String) {
                handler.post { handleServerMessage(text) }
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                handler.post { handleDisconnect() }
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                handler.post { handleDisconnect() }
            }
        })
    }

    private fun handleDisconnect() {
        isConnected = false
        webSocket = null
        handler.removeCallbacks(onlineNotifTickRunnable)
        if (isDestroyed) return

        // 从在线平滑切回离线时，继承已经累计的活跃进度，不归零！
        val now = System.currentTimeMillis()
        if (onlinePhase == "ACTIVE" && onlineNextBreakAtMs > 0L) {
            val localTarget = onlineNextBreakAtMs - serverClockOffsetMs
            val remainMs = (localTarget - now).coerceAtLeast(0L)
            val alreadyElapsed = (workDurationSec * 1000L - remainMs).coerceAtLeast(0L)
            if (alreadyElapsed > offlineAccumulatedMs) {
                offlineAccumulatedMs = alreadyElapsed
            }
        }

        enterOfflineMode(now)

        if (isLanAddress(serverUrl) && !isOnWifi()) return
        if (!hasAnyInternet()) return

        val delayMs = minOf(60_000L, 3_000L * (1L shl minOf(4, reconnectAttempt)))
        reconnectAttempt++
        handler.removeCallbacks(reconnectRunnable)
        handler.postDelayed(reconnectRunnable, delayMs)
    }

    // ==================== 外出离线独立护眼与自动补传 ====================

    private fun enterOfflineMode(now: Long) {
        if (isScreenActive && offlineSegmentStartMs == 0L) {
            offlineSegmentStartMs = now
        }
        if (isScreenActive) {
            handler.removeCallbacks(offlineTickRunnable)
            handler.postDelayed(offlineTickRunnable, 15_000L)
        }
        persistOfflineProgress()
        updateOfflineNotification()
    }

    private fun onOfflineScreenUnlocked(now: Long) {
        if (offlineLastIdleMs > 0L && (now - offlineLastIdleMs) >= autoResetIdleSec * 1000L) {
            offlineAccumulatedMs = 0L
            offlineBreakDueNotified = false
            offlineSnoozeUntilMs = 0L
        }
        offlineSegmentStartMs = now
        handler.removeCallbacks(offlineTickRunnable)
        handler.postDelayed(offlineTickRunnable, 15_000L)
        persistOfflineProgress()
        updateOfflineNotification()
    }

    private fun onOfflineScreenOff(now: Long) {
        if (offlineSegmentStartMs > 0L) {
            val dur = (now - offlineSegmentStartMs).coerceAtLeast(0L)
            offlineStore.addSegment(deviceId, offlineSegmentStartMs, now)
            offlineAccumulatedMs += dur
            offlineSegmentStartMs = 0L
        }
        offlineLastIdleMs = now
        persistOfflineProgress()
        updateOfflineNotification()
    }

    private fun isWithinOfflineDnd(): Boolean {
        if (!dndEnabled) return false
        fun parseMin(hhmm: String): Int {
            val parts = hhmm.split(":")
            val h = parts.getOrNull(0)?.toIntOrNull() ?: 0
            val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
            return h * 60 + m
        }
        val cal = Calendar.getInstance()
        val cur = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        val s = parseMin(dndStart)
        val e = parseMin(dndEnd)
        if (s == e) return false
        return if (s < e) cur in s until e else (cur >= s || cur < e)
    }

    private fun evaluateOfflineEyeStrain() {
        val now = System.currentTimeMillis()
        val liveDur = if (offlineSegmentStartMs > 0L) (now - offlineSegmentStartMs).coerceAtLeast(0L) else 0L
        val totalActiveMs = offlineAccumulatedMs + liveDur
        val workMs = workDurationSec * 1000L

        if (offlineSnoozeUntilMs > 0L && now < offlineSnoozeUntilMs) {
            updateOfflineNotification()
            return
        }

        if (totalActiveMs >= workMs && !offlineBreakDueNotified && !isWithinOfflineDnd()) {
            offlineBreakDueNotified = true
            showHighPriorityBreakNotification(
                "20-20-20 护眼时间到！（离线守护）",
                "已连续看手机 ${workDurationSec / 60} 分钟，请远眺 $shortBreakSec 秒放松双眼。"
            )
        }
        updateOfflineNotification()
    }

    private fun formatRemainingZh(ms: Long): String {
        val totalSec = (ms.coerceAtLeast(0L) + 999L) / 1000L
        val min = totalSec / 60L
        val sec = totalSec % 60L
        return if (min > 0L) "${min}分${sec}秒" else "${sec}秒"
    }

    private fun updateOfflineNotification() {
        val (segCount, evCount) = offlineStore.getCounts()
        val pending = segCount + evCount
        val now = System.currentTimeMillis()
        val targetMs = computeOfflineNextBreakAtMs()
        val remainMs = if (targetMs > now) targetMs - now else 0L

        val suffix = if (pending > 0) " · 待补传${pending}条" else ""
        val prefix = if (isLanAddress(serverUrl) && !isOnWifi()) {
            "外出离线守护"
        } else if (buildWsUrl() == null) {
            "单机离线守护"
        } else {
            "离线守护"
        }

        val text = when {
            offlineBreakDueNotified -> "$prefix · 用眼时间到，请远眺休息！"
            isScreenActive && targetMs > now -> "$prefix · 剩余 ${formatRemainingZh(remainMs)}$suffix"
            else -> "$prefix · 息屏休眠中$suffix"
        }
        val chronometerTarget = if (isScreenActive && targetMs > now && !offlineBreakDueNotified) targetMs else 0L
        updateGuardNotification(text, chronometerTarget)
    }

    private fun flushOfflineDataAsync() {
        if (isFlushingOffline) return
        val base = serverUrl.trim().trimEnd('/')
        if (base.isEmpty() || !base.startsWith("http")) return
        val payload = offlineStore.snapshotPayload() ?: return

        isFlushingOffline = true
        val body = payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val req = Request.Builder()
            .url("$base/api/v1/sync/batch")
            .header("x-sync-key", syncKey)
            .post(body)
            .build()

        httpClient.newCall(req).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                isFlushingOffline = false
            }

            override fun onResponse(call: Call, response: Response) {
                response.use { resp ->
                    isFlushingOffline = false
                    if (resp.isSuccessful) {
                        offlineStore.clearAll()
                        handler.post { refreshOnlineNotification() }
                    }
                }
            }
        })
    }

    private fun handleNotificationAction(action: String, snoozeSec: Int?) {
        val now = System.currentTimeMillis()
        if (isConnected) {
            sendBreakAction(action, snoozeSec)
            return
        }
        offlineStore.addBreakEvent(deviceId, deviceName, action, snoozeSec, now)
        if (offlineSegmentStartMs > 0L) {
            offlineStore.addSegment(deviceId, offlineSegmentStartMs, now)
            offlineSegmentStartMs = if (isScreenActive) now else 0L
        }
        if (action == "snooze") {
            offlineSnoozeUntilMs = now + (snoozeSec ?: 300) * 1000L
            offlineBreakDueNotified = false
        } else if (action == "pause") {
            offlineSegmentStartMs = 0L
        } else if (action == "resume") {
            if (isScreenActive) offlineSegmentStartMs = now
        } else {
            offlineAccumulatedMs = 0L
            offlineSnoozeUntilMs = 0L
            offlineBreakDueNotified = false
        }
        persistOfflineProgress()
        updateOfflineNotification()
    }

    // ==================== 在线 WebSocket 消息处理与精准通知倒计时 ====================

    private fun refreshOnlineNotification() {
        if (!isConnected) return
        val now = System.currentTimeMillis()
        var targetLocalMs = 0L

        val summary = when {
            onlineInGame && onlineDeferredByGame -> "🎮 电脑游戏中 · 本局结束后提醒休息"
            onlineInGame -> "🎮 电脑游戏防打扰中"
            onlinePhase == "ACTIVE" && onlineNextBreakAtMs > 0L -> {
                targetLocalMs = onlineNextBreakAtMs - serverClockOffsetMs
                val remain = (targetLocalMs - now).coerceAtLeast(0L)
                if (remain > 0L) "用眼计时中 · 剩余 ${formatRemainingZh(remain)}" else "用眼时间到，准备休息"
            }
            onlinePhase == "RESTING" && onlineRestEndsAtMs > 0L -> {
                targetLocalMs = onlineRestEndsAtMs - serverClockOffsetMs
                val remain = (targetLocalMs - now).coerceAtLeast(0L)
                "正在远眺护眼 · 剩余 ${formatRemainingZh(remain)}"
            }
            onlinePhase == "SNOOZED" && onlineSnoozeUntilMs > 0L -> {
                targetLocalMs = onlineSnoozeUntilMs - serverClockOffsetMs
                val remain = (targetLocalMs - now).coerceAtLeast(0L)
                "已推迟提醒 · 剩余 ${formatRemainingZh(remain)}"
            }
            onlinePhase == "BREAK_DUE" -> "用眼时间到，请向 6 米外远眺！"
            onlinePhase == "PAUSED" -> "已暂停护眼计时"
            else -> "全设备空闲 · 已准备跨端接力"
        }

        updateGuardNotification(summary, if (targetLocalMs > now) targetLocalMs else 0L)
    }

    private fun handleServerMessage(raw: String) {
        try {
            val json = JSONObject(raw)
            val serverTime = json.optLong("serverTimeMs", 0L)
            if (serverTime > 0L) {
                serverClockOffsetMs = serverTime - System.currentTimeMillis()
            }

            when (json.optString("type")) {
                "settings.updated" -> {
                    json.optJSONObject("settings")?.let { saveRulesToPrefs(it) }
                }
                "welcome", "state.updated" -> {
                    json.optJSONObject("settings")?.let { saveRulesToPrefs(it) }
                    val state = json.optJSONObject("state") ?: return
                    onlinePhase = state.optString("phase", "IDLE")
                    onlineAccumulatedMs = state.optLong("accumulatedActiveMs", 0L)
                    onlineNextBreakAtMs = state.optLong("nextBreakAtMs", 0L)
                    onlineRestEndsAtMs = state.optLong("restEndsAtMs", 0L)
                    onlineSnoozeUntilMs = state.optLong("snoozeUntilMs", 0L)
                    onlineInGame = state.optBoolean("inGame", false)
                    onlineDeferredByGame = state.optBoolean("breakDeferredByGame", false)

                    refreshOnlineNotification()
                    if (onlinePhase != "BREAK_DUE" || onlineInGame || onlineDeferredByGame) {
                        cancelBreakNotification()
                    }
                }
                "break.trigger" -> {
                    val stateObj = json.optJSONObject("state")
                    if (stateObj?.optBoolean("inGame", false) == true) return
                    val targetId = json.optString("targetDeviceId", "")
                    val afterGame = json.optBoolean("afterGame", false)
                    val shouldAlertHere = isScreenActive || targetId.isEmpty() || targetId == deviceId
                    if (shouldAlertHere) {
                        val breakType = json.optString("breakType", "short")
                        val durationSec = json.optInt("durationSec", 20)
                        val title = when {
                            afterGame -> "🎮 刚打完一局游戏，该护眼休息啦！"
                            breakType == "long" -> "该长休息一下啦！"
                            else -> "20-20-20 护眼时间到！"
                        }
                        val body = if (breakType == "long") {
                            "请点击「完成休息」，离开屏幕休息 ${durationSec / 60} 分钟。"
                        } else {
                            "请点击「完成休息」，向 6 米外凝望 $durationSec 秒放松双眼。"
                        }
                        showHighPriorityBreakNotification(title, body)
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun sendJson(obj: JSONObject) {
        webSocket?.send(obj.toString())
    }

    private fun sendHello() {
        sendJson(JSONObject().apply {
            put("type", "hello")
            put("deviceId", deviceId)
            put("deviceName", deviceName)
            put("platform", "android")
            put("isActive", isScreenActive)
            put("clientTsMs", System.currentTimeMillis() + serverClockOffsetMs)
        })
    }

    private fun sendDeviceActive() {
        sendJson(JSONObject().apply {
            put("type", "device.active")
            put("eventId", "and_${System.currentTimeMillis()}")
            put("deviceId", deviceId)
            put("deviceName", deviceName)
            put("platform", "android")
            put("clientTsMs", System.currentTimeMillis() + serverClockOffsetMs)
        })
    }

    private fun sendDeviceIdle(ts: Long) {
        sendJson(JSONObject().apply {
            put("type", "device.idle")
            put("eventId", "and_idle_$ts")
            put("deviceId", deviceId)
            put("lastInputAtMs", ts + serverClockOffsetMs)
            put("clientTsMs", ts + serverClockOffsetMs)
        })
    }

    private fun sendBreakAction(action: String, snoozeSec: Int?) {
        sendJson(JSONObject().apply {
            put("type", "break.action")
            put("eventId", "and_act_${System.currentTimeMillis()}")
            put("deviceId", deviceId)
            put("action", action)
            if (snoozeSec != null) put("snoozeSec", snoozeSec)
            put("clientTsMs", System.currentTimeMillis() + serverClockOffsetMs)
        })
    }

    private fun broadcastLocalState(active: Boolean) {
        val intent = Intent(ACTION_SCREEN_STATE).apply {
            setPackage(packageName)
            putExtra(EXTRA_IS_ACTIVE, active)
            putExtra(EXTRA_TIMESTAMP, System.currentTimeMillis())
        }
        sendBroadcast(intent)
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_GUARD, "护眼后台守护", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "保持与 Windows 桌面端的实时用眼无缝接力与离线守护"
                    setShowBadge(false)
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_BREAK, "护眼休息强提醒", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "到达 20-20-20 用眼阈值时横幅强提醒"
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0, 200, 120, 200)
                }
            )
        }
    }

    private fun buildGuardNotification(statusText: String, countdownTargetLocalMs: Long): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pi = PendingIntent.getActivity(
            this, 0, launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = NotificationCompat.Builder(this, CHANNEL_GUARD)
            .setContentTitle("Anti-Eye 跨端护眼守护中")
            .setContentText(statusText)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentIntent(pi)
            .setOngoing(true)
            .setOnlyAlertOnce(true)

        // 使用 Android 系统原生倒计时 Chronometer：零耗电且在通知栏精确到秒实时跳动！
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && countdownTargetLocalMs > System.currentTimeMillis()) {
            builder
                .setWhen(countdownTargetLocalMs)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
        } else {
            builder.setShowWhen(false)
        }

        return builder.build()
    }

    private fun updateGuardNotification(statusText: String, countdownTargetLocalMs: Long) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_GUARD_ID, buildGuardNotification(statusText, countdownTargetLocalMs))
    }

    private fun showHighPriorityBreakNotification(title: String, body: String) {
        val openIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openPi = PendingIntent.getActivity(
            this, 10, openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val restPi = PendingIntent.getService(
            this, 11,
            Intent(this, EyeGuardService::class.java).setAction(ACTION_BREAK_REST),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val snoozePi = PendingIntent.getService(
            this, 12,
            Intent(this, EyeGuardService::class.java).setAction(ACTION_BREAK_SNOOZE),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(this, CHANNEL_BREAK)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openPi)
            .setFullScreenIntent(openPi, true)
            .addAction(0, "完成休息", restPi)
            .addAction(0, "推迟 5 分钟", snoozePi)
            .setAutoCancel(true)
            .build()

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_BREAK_ID, notif)
    }

    private fun cancelBreakNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(NOTIF_BREAK_ID)
    }
}
