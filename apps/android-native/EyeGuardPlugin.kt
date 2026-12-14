package com.antieye.app

import android.Manifest
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.journeyapps.barcodescanner.ScanIntentResult
import com.journeyapps.barcodescanner.ScanOptions

@CapacitorPlugin(
    name = "EyeGuard",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS]
        ),
        Permission(
            alias = "camera",
            strings = [Manifest.permission.CAMERA]
        )
    ]
)
class EyeGuardPlugin : Plugin() {

    private val localReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val isActive = intent?.getBooleanExtra(EyeGuardService.EXTRA_IS_ACTIVE, true) ?: true
            val ts = intent?.getLongExtra(EyeGuardService.EXTRA_TIMESTAMP, System.currentTimeMillis())
                ?: System.currentTimeMillis()
            val payload = JSObject().apply {
                put("isActive", isActive)
                put("timestampMs", ts)
            }
            notifyListeners("screenStateChange", payload)
        }
    }

    override fun load() {
        val filter = IntentFilter(EyeGuardService.ACTION_SCREEN_STATE)
        ContextCompat.registerReceiver(context, localReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun handleOnDestroy() {
        try {
            context.unregisterReceiver(localReceiver)
        } catch (_: Exception) {
        }
    }

    @PluginMethod
    fun startMonitoring(call: PluginCall) {
        val serverUrl = call.getString("serverUrl") ?: ""
        val syncKey = call.getString("syncKey") ?: "my-anti-eye-room"
        val deviceId = call.getString("deviceId") ?: ""
        val deviceName = call.getString("deviceName") ?: (Build.MODEL ?: "Android 手机")

        val prefs = context.getSharedPreferences(EyeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(EyeGuardService.KEY_SERVER_URL, serverUrl)
            .putString(EyeGuardService.KEY_SYNC_KEY, syncKey)
            .putString(EyeGuardService.KEY_DEVICE_ID, deviceId)
            .putString(EyeGuardService.KEY_DEVICE_NAME, deviceName)
            .putBoolean(EyeGuardService.KEY_ENABLED, true)
            .apply()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        ) {
            requestPermissionForAlias("notifications", call, "onNotificationPermissionResult")
            return
        }

        launchForegroundService()
        call.resolve()
    }

    @PermissionCallback
    private fun onNotificationPermissionResult(call: PluginCall) {
        launchForegroundService()
        call.resolve()
    }

    @PluginMethod
    fun requestCameraPermission(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        requestPermissionForAlias("camera", call, "onCameraPermissionResult")
    }

    @PermissionCallback
    private fun onCameraPermissionResult(call: PluginCall) {
        val granted = getPermissionState("camera") == PermissionState.GRANTED
        call.resolve(JSObject().put("granted", granted))
    }

    /**
     * 原生 Android 全屏扫码（基于 ZXing，无需 GMS、不依赖 WebView getUserMedia）
     */
    @PluginMethod
    fun scanQrCode(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "onCameraPermissionForScan")
            return
        }
        launchNativeQrScanner(call)
    }

    @PermissionCallback
    private fun onCameraPermissionForScan(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.resolve(JSObject().put("denied", true))
            return
        }
        launchNativeQrScanner(call)
    }

    private fun launchNativeQrScanner(call: PluginCall) {
        try {
            val options = ScanOptions().apply {
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt("请将电脑端 Anti-Eye 配对二维码放入取景框内")
                setBeepEnabled(false)
                setOrientationLocked(false)
            }
            val intent = options.createScanIntent(context)
            startActivityForResult(call, intent, "onScanQrResult")
        } catch (e: Exception) {
            call.reject("启动原生扫码失败: ${e.message}")
        }
    }

    @ActivityCallback
    private fun onScanQrResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val parsed = ScanIntentResult.parseActivityResult(result.resultCode, result.data)
        val raw = parsed?.contents ?: result.data?.getStringExtra("SCAN_RESULT")
        if (!raw.isNullOrBlank()) {
            call.resolve(JSObject().put("rawValue", raw))
        } else {
            call.resolve(JSObject().put("cancelled", true))
        }
    }

    @PluginMethod
    fun getGuardHealth(call: PluginCall) {
        val notifOk = NotificationManagerCompat.from(context).areNotificationsEnabled()
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pm.isIgnoringBatteryOptimizations(context.packageName)
        } else {
            true
        }
        val (segs, evs) = OfflineStore(context).getCounts()
        call.resolve(JSObject().apply {
            put("notificationsGranted", notifOk)
            put("ignoringBatteryOptimizations", batteryOk)
            put("pendingSegments", segs)
            put("pendingEvents", evs)
        })
    }

    @PluginMethod
    fun getNativeState(call: PluginCall) {
        val json = EyeGuardService.getNativeStateJson(context)
        call.resolve(JSObject.fromJSONObject(json))
    }

    @PluginMethod
    fun sendNativeBreakAction(call: PluginCall) {
        val action = call.getString("action") ?: return call.resolve()
        val intent = Intent(context, EyeGuardService::class.java).apply {
            this.action = EyeGuardService.ACTION_UI_BREAK_ACTION
            putExtra(EyeGuardService.EXTRA_ACTION_NAME, action)
            val snooze = call.getInt("snoozeSec")
            if (snooze != null) putExtra(EyeGuardService.EXTRA_SNOOZE_SEC, snooze)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        } catch (_: Exception) {
        }
        call.resolve()
    }

    private fun launchForegroundService() {
        val intent = Intent(context, EyeGuardService::class.java).setAction(EyeGuardService.ACTION_RECONFIGURE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent)
        } else {
            context.startService(intent)
        }
    }

    @PluginMethod
    fun stopMonitoring(call: PluginCall) {
        val prefs = context.getSharedPreferences(EyeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(EyeGuardService.KEY_ENABLED, false).apply()
        context.stopService(Intent(context, EyeGuardService::class.java))
        call.resolve()
    }

    @PluginMethod
    fun openBatterySettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:${context.packageName}")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
        } catch (_: Exception) {
            try {
                context.startActivity(
                    Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                )
            } catch (_: Exception) {
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun openNotificationSettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
        } catch (_: Exception) {
        }
        call.resolve()
    }

    @PluginMethod
    fun notifyBreak(call: PluginCall) {
        val title = call.getString("title") ?: "20-20-20 护眼时间到！"
        val body = call.getString("body") ?: "请向 6 米外远眺 20 秒，放松睫状肌。"
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notif = NotificationCompat.Builder(context, EyeGuardService.CHANNEL_BREAK)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .build()
        nm.notify(EyeGuardService.NOTIF_BREAK_ID, notif)
        call.resolve()
    }
}
