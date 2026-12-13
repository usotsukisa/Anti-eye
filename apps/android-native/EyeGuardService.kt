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
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Anti-Eye Android 原生独立后台守护服务：
 * 脱离 WebView 在原生 Kotlin 进程常驻，直接通过 OkHttp WebSocket 与同步服务保持轻连接：
 * 1. 系统级监听亮屏解锁（ACTION_USER_PRESENT）与息屏（ACTION_SCREEN_OFF），刷其他 App 时也能精准计时与无缝接力
 * 2. 息屏后立刻停止心跳，零后台轮询，极低耗电
 * 3. 到达休息时间立即弹出高优先级悬浮通知（含「立即远眺」「推迟 5 分钟」通知栏快捷操作按钮），不打开 App 也能响应
 */
class EyeGuardService : Service() {

    companion object {
        const val PREFS_NAME = "anti_eye_native_prefs"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_SYNC_KEY = "sync_key"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_DEVICE_NAME = "device_name"
        const val KEY_ENABLED = "monitoring_enabled"

        const val CHANNEL_GUARD = "anti_eye_guard_channel"
        const val CHANNEL_BREAK = "anti_eye_break_channel"
        const val NOTIF_GUARD_ID = 3847
        const val NOTIF_BREAK_ID = 3848

        const val ACTION_START = "com.antieye.app.ACTION_START"
        const val ACTION_RECONFIGURE = "com.antieye.app.ACTION_RECONFIGURE"
        const val ACTION_BREAK_REST = "com.antieye.app.ACTION_BREAK_REST"
        const val ACTION_BREAK_SNOOZE = "com.antieye.app.ACTION_BREAK_SNOOZE"
        const val ACTION_BREAK_SKIP = "com.antieye.app.ACTION_BREAK_SKIP"
        const val ACTION_SCREEN_STATE = "com.antieye.app.SCREEN_STATE"
        const val EXTRA_IS_ACTIVE = "isActive"
        const val EXTRA_TIMESTAMP = "timestampMs"
    }

    private val handler = Handler(Looper.getMainLooper())
    private val httpClient = OkHttpClient.Builder()
        .pingInterval(25, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private var webSocket: WebSocket? = null
    private var isScreenActive = true
    private var isConnected = false
    private var reconnectAttempt = 0
    private var isDestroyed = false

    private var serverUrl = ""
    private var syncKey = "my-anti-eye-room"
    private var deviceId = ""
    private var deviceName = "Android 手机"

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            if (!isDestroyed && isScreenActive && isConnected) {
                sendDeviceActive()
            }
            if (!isDestroyed && isScreenActive) {
                handler.postDelayed(this, 30_000L)
            }
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            when (action) {
                Intent.ACTION_USER_PRESENT -> {
                    isScreenActive = true
                    sendDeviceActive()
                    broadcastLocalState(true)
                    handler.removeCallbacks(heartbeatRunnable)
                    handler.postDelayed(heartbeatRunnable, 30_000L)
                }
                Intent.ACTION_SCREEN_OFF -> {
                    isScreenActive = false
                    handler.removeCallbacks(heartbeatRunnable)
                    sendDeviceIdle(System.currentTimeMillis())
                    broadcastLocalState(false)
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        createChannels()
        loadConfigFromPrefs()

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        isScreenActive = pm.isInteractive

        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        ContextCompat.registerReceiver(this, screenReceiver, filter, ContextCompat.RECEIVER_EXPORTED)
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
            buildGuardNotification("正在连接跨端同步服务…"),
            fgType
        )

        when (intent?.action) {
            ACTION_BREAK_REST -> {
                sendBreakAction("start_rest", null)
                cancelBreakNotification()
                return START_STICKY
            }
            ACTION_BREAK_SNOOZE -> {
                sendBreakAction("snooze", 300)
                cancelBreakNotification()
                return START_STICKY
            }
            ACTION_BREAK_SKIP -> {
                sendBreakAction("skip", null)
                cancelBreakNotification()
                return START_STICKY
            }
            ACTION_RECONFIGURE -> {
                loadConfigFromPrefs()
                reconnectWebSocket()
                return START_STICKY
            }
        }

        loadConfigFromPrefs()
        if (webSocket == null) {
            connectWebSocket()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        isDestroyed = true
        handler.removeCallbacksAndMessages(null)
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Exception) {
        }
        webSocket?.close(1000, "Service stopped")
        webSocket = null
        httpClient.dispatcher.executorService.shutdown()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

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
        webSocket?.close(1000, "Reconfigure")
        webSocket = null
        isConnected = false
        reconnectAttempt = 0
        connectWebSocket()
    }

    private fun connectWebSocket() {
        if (isDestroyed) return
        val wsUrl = buildWsUrl()
        if (wsUrl == null) {
            updateGuardNotification("尚未绑定电脑地址 · 请在 App「设备」页填入局域网地址")
            return
        }

        val request = Request.Builder().url(wsUrl).build()
        webSocket = httpClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                isConnected = true
                reconnectAttempt = 0
                sendHello()
                if (isScreenActive) {
                    handler.removeCallbacks(heartbeatRunnable)
                    handler.postDelayed(heartbeatRunnable, 30_000L)
                }
                updateGuardNotification("已开启实时跨端接力守护")
            }

            override fun onMessage(ws: WebSocket, text: String) {
                handleServerMessage(text)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                handleDisconnect()
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                handleDisconnect()
            }
        })
    }

    private fun handleDisconnect() {
        isConnected = false
        webSocket = null
        if (isDestroyed) return
        updateGuardNotification("连接已断开，正在自动重连…")
        val delayMs = minOf(30_000L, 2_000L * (1L shl minOf(4, reconnectAttempt)))
        reconnectAttempt++
        handler.postDelayed({ connectWebSocket() }, delayMs)
    }

    private fun handleServerMessage(raw: String) {
        try {
            val json = JSONObject(raw)
            when (json.optString("type")) {
                "welcome", "state.updated" -> {
                    val state = json.optJSONObject("state") ?: return
                    val phase = state.optString("phase", "IDLE")
                    val inGame = state.optBoolean("inGame", false)
                    val deferred = state.optBoolean("breakDeferredByGame", false)
                    val nextBreakAt = state.optLong("nextBreakAtMs", 0L)
                    val summary = when {
                        inGame && deferred -> "🎮 游戏防打扰中 · 本局结束后将提醒休息"
                        inGame -> "🎮 游戏防打扰中（不会打断对局）"
                        phase == "ACTIVE" -> {
                            val remainMin = if (nextBreakAt > System.currentTimeMillis()) {
                                maxOf(1L, (nextBreakAt - System.currentTimeMillis() + 59_999L) / 60_000L)
                            } else 0L
                            "用眼计时中 · 约 $remainMin 分钟后休息"
                        }
                        phase == "RESTING" -> "正在远眺护眼休息中…"
                        phase == "BREAK_DUE" -> "用眼时间到，请向 6 米外远眺！"
                        phase == "SNOOZED" -> "已推迟休息提醒"
                        phase == "PAUSED" -> "已暂停护眼计时"
                        else -> "全设备空闲 · 已准备跨端接力"
                    }
                    updateGuardNotification(summary)
                    if (phase != "BREAK_DUE" || inGame || deferred) {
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
                            "请点击「立即远眺」，离开屏幕休息 ${durationSec / 60} 分钟。"
                        } else {
                            "请点击「立即远眺」，向 6 米外凝望 $durationSec 秒放松双眼。"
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
            put("clientTsMs", System.currentTimeMillis())
        })
    }

    private fun sendDeviceActive() {
        sendJson(JSONObject().apply {
            put("type", "device.active")
            put("eventId", "and_${System.currentTimeMillis()}")
            put("deviceId", deviceId)
            put("deviceName", deviceName)
            put("platform", "android")
            put("clientTsMs", System.currentTimeMillis())
        })
    }

    private fun sendDeviceIdle(ts: Long) {
        sendJson(JSONObject().apply {
            put("type", "device.idle")
            put("eventId", "and_idle_$ts")
            put("deviceId", deviceId)
            put("lastInputAtMs", ts)
            put("clientTsMs", ts)
        })
    }

    private fun sendBreakAction(action: String, snoozeSec: Int?) {
        sendJson(JSONObject().apply {
            put("type", "break.action")
            put("eventId", "and_act_${System.currentTimeMillis()}")
            put("deviceId", deviceId)
            put("action", action)
            if (snoozeSec != null) put("snoozeSec", snoozeSec)
            put("clientTsMs", System.currentTimeMillis())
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
                    description = "保持与 Windows 桌面端的实时用眼无缝接力"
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

    private fun buildGuardNotification(statusText: String): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pi = PendingIntent.getActivity(
            this, 0, launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_GUARD)
            .setContentTitle("Anti-Eye 跨端护眼守护中")
            .setContentText(statusText)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentIntent(pi)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }

    private fun updateGuardNotification(statusText: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_GUARD_ID, buildGuardNotification(statusText))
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
            .addAction(0, "立即远眺", restPi)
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
