package com.antieye.app

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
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
import org.json.JSONObject

@CapacitorPlugin(
    name = "EyeGuard",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS]
        )
    ]
)
class EyeGuardPlugin : Plugin() {

    private val stateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val raw = intent?.getStringExtra(EyeGuardService.EXTRA_SNAPSHOT_JSON) ?: return
            try {
                val obj = JSObject(raw)
                notifyListeners("stateUpdate", obj)
            } catch (_: Exception) {
            }
        }
    }

    override fun load() {
        val filter = IntentFilter(EyeGuardService.ACTION_STATE_UPDATE)
        ContextCompat.registerReceiver(context, stateReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun handleOnDestroy() {
        try {
            context.unregisterReceiver(stateReceiver)
        } catch (_: Exception) {
        }
    }

    @PluginMethod
    fun ensureStarted(call: PluginCall) {
        val prefs = context.getSharedPreferences(EyeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(EyeGuardService.KEY_ENABLED, true).apply()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        ) {
            requestPermissionForAlias("notifications", call, "onNotificationPermissionResult")
            return
        }

        launchService(Intent(context, EyeGuardService::class.java).setAction(EyeGuardService.ACTION_START))
        call.resolve(JSObject.fromJSONObject(EyeGuardService.getSnapshotJson(context)))
    }

    @PermissionCallback
    private fun onNotificationPermissionResult(call: PluginCall) {
        launchService(Intent(context, EyeGuardService::class.java).setAction(EyeGuardService.ACTION_START))
        call.resolve(JSObject.fromJSONObject(EyeGuardService.getSnapshotJson(context)))
    }

    @PluginMethod
    fun getSnapshot(call: PluginCall) {
        val snap = EyeGuardService.getSnapshotJson(context)
        call.resolve(JSObject.fromJSONObject(snap))
    }

    @PluginMethod
    fun performAction(call: PluginCall) {
        val action = call.getString("action") ?: return call.resolve()
        val intent = Intent(context, EyeGuardService::class.java).apply {
            this.action = EyeGuardService.ACTION_UI_ACTION
            putExtra(EyeGuardService.EXTRA_ACTION_NAME, action)
            val snooze = call.getInt("snoozeSec")
            if (snooze != null) putExtra(EyeGuardService.EXTRA_SNOOZE_SEC, snooze)
        }
        launchService(intent)
        call.resolve()
    }

    @PluginMethod
    fun updateSettings(call: PluginCall) {
        val patch = call.getObject("patch") ?: JSObject()
        val intent = Intent(context, EyeGuardService::class.java).apply {
            action = EyeGuardService.ACTION_UI_SETTINGS
            putExtra(EyeGuardService.EXTRA_SETTINGS_PATCH, patch.toString())
        }
        launchService(intent)
        call.resolve()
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
        val overlayOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
        call.resolve(JSObject().apply {
            put("notificationsGranted", notifOk)
            put("ignoringBatteryOptimizations", batteryOk)
            put("overlayGranted", overlayOk)
            put("manufacturer", Build.MANUFACTURER ?: "")
        })
    }

    @PluginMethod
    fun openOverlaySettings(call: PluginCall) {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}")
            ).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
        } catch (_: Exception) {
        }
        call.resolve()
    }

    @PluginMethod
    fun testSound(call: PluginCall) {
        launchService(Intent(context, EyeGuardService::class.java).setAction(EyeGuardService.ACTION_TEST_SOUND))
        call.resolve()
    }

    @PluginMethod
    fun previewBubble(call: PluginCall) {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
        if (granted) {
            launchService(Intent(context, EyeGuardService::class.java).setAction(EyeGuardService.ACTION_PREVIEW_BUBBLE))
        }
        call.resolve(JSObject().put("shown", granted))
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

    private fun launchService(intent: Intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        } catch (_: Exception) {
        }
    }
}
