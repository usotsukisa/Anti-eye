package com.antieye.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * 手机重启后自动恢复 Anti-Eye 原生护眼守护服务
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            val prefs = context.getSharedPreferences(EyeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
            if (prefs.getBoolean(EyeGuardService.KEY_ENABLED, false)) {
                val svcIntent = Intent(context, EyeGuardService::class.java).setAction(EyeGuardService.ACTION_START)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(svcIntent)
                } else {
                    context.startService(svcIntent)
                }
            }
        }
    }
}
