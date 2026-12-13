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
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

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
