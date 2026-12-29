package com.antieye.app

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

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

    @PluginMethod
    fun getAppVersion(call: PluginCall) {
        call.resolve(JSObject().put("versionName", getCurrentVersionName()))
    }

    @PluginMethod
    fun checkForUpdate(call: PluginCall) {
        val currentVersion = getCurrentVersionName()
        val fallbackHtml = "https://github.com/usotsukisa/Anti-eye/releases"
        Thread {
            var conn: HttpURLConnection? = null
            try {
                conn = openUrlFollowingRedirects(
                    "https://api.github.com/repos/usotsukisa/Anti-eye/releases/latest",
                    accept = "application/vnd.github+json"
                )
                val code = conn.responseCode
                if (code == HttpURLConnection.HTTP_NOT_FOUND) {
                    call.resolve(JSObject().apply {
                        put("currentVersion", currentVersion)
                        put("latestVersion", currentVersion)
                        put("hasUpdate", false)
                        put("releaseNotes", "")
                        put("downloadUrl", JSONObject.NULL)
                        put("assetName", JSONObject.NULL)
                        put("assetSize", 0)
                        put("htmlUrl", fallbackHtml)
                        put("publishedAt", JSONObject.NULL)
                    })
                    return@Thread
                }
                if (code !in 200..299) {
                    throw Exception("GitHub API HTTP $code")
                }

                val body = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                val data = JSONObject(body)
                val latestVersion = data.optString("tag_name", currentVersion).trim().removePrefix("v").removePrefix("V")
                val assets = data.optJSONArray("assets")

                var preferredApk: JSONObject? = null
                var fallbackApk: JSONObject? = null
                if (assets != null) {
                    for (i in 0 until assets.length()) {
                        val a = assets.optJSONObject(i) ?: continue
                        val name = a.optString("name", "")
                        if (name.endsWith(".apk", ignoreCase = true)) {
                            if (name.contains("FarLook", ignoreCase = true) && name.contains("Release", ignoreCase = true)) {
                                preferredApk = a
                                break
                            }
                            if (fallbackApk == null) fallbackApk = a
                        }
                    }
                }
                val apkAsset = preferredApk ?: fallbackApk
                val hasUpdate = compareSemver(latestVersion, currentVersion) > 0 && apkAsset != null

                call.resolve(JSObject().apply {
                    put("currentVersion", currentVersion)
                    put("latestVersion", latestVersion)
                    put("hasUpdate", hasUpdate)
                    put("releaseNotes", data.optString("body", "").trim())
                    put("downloadUrl", apkAsset?.optString("browser_download_url") ?: JSONObject.NULL)
                    put("assetName", apkAsset?.optString("name") ?: JSONObject.NULL)
                    put("assetSize", apkAsset?.optLong("size", 0L) ?: 0L)
                    put("htmlUrl", data.optString("html_url", fallbackHtml))
                    put("publishedAt", data.optString("published_at", "").takeIf { it.isNotBlank() } ?: JSONObject.NULL)
                })
            } catch (e: Exception) {
                call.resolve(JSObject().apply {
                    put("currentVersion", currentVersion)
                    put("latestVersion", currentVersion)
                    put("hasUpdate", false)
                    put("releaseNotes", "")
                    put("downloadUrl", JSONObject.NULL)
                    put("assetName", JSONObject.NULL)
                    put("assetSize", 0)
                    put("htmlUrl", fallbackHtml)
                    put("publishedAt", JSONObject.NULL)
                    put("error", e.message ?: "检查更新失败，请稍后重试")
                })
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Exception) {
                }
            }
        }.apply {
            name = "FarLook-CheckUpdate"
            isDaemon = true
        }.start()
    }

    @PluginMethod
    fun downloadAndInstallUpdate(call: PluginCall) {
        val downloadUrl = call.getString("downloadUrl") ?: ""
        val assetName = call.getString("assetName") ?: "FarLook-Release-Android.apk"
        if (!downloadUrl.startsWith("https://", ignoreCase = true)) {
            call.resolve(JSObject().apply {
                put("ok", false)
                put("error", "无效的更新下载地址")
            })
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            try {
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                ).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(intent)
            } catch (_: Exception) {
            }
            call.resolve(JSObject().apply {
                put("ok", false)
                put("needsInstallPermission", true)
                put("error", "请先开启「允许来自此来源的应用」，开启后返回再点一次更新")
            })
            return
        }

        val safeName = assetName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val updateDir = File(context.cacheDir, "updates")
        if (!updateDir.exists()) updateDir.mkdirs()
        updateDir.listFiles()?.forEach { f ->
            if (f.name.endsWith(".apk") || f.name.endsWith(".part")) {
                try { f.delete() } catch (_: Exception) {}
            }
        }
        val apkFile = File(updateDir, if (safeName.endsWith(".apk", true)) safeName else "$safeName.apk")
        val partFile = File(updateDir, "${apkFile.name}.part")

        Thread {
            var conn: HttpURLConnection? = null
            try {
                notifyListeners("updateProgress", JSObject().apply {
                    put("status", "downloading")
                    put("percent", 0)
                    put("downloadedBytes", 0L)
                    put("totalBytes", 0L)
                })

                conn = openUrlFollowingRedirects(downloadUrl)
                val code = conn.responseCode
                if (code !in 200..299) {
                    throw Exception("下载失败 (HTTP $code)")
                }

                val totalBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    conn.contentLengthLong
                } else {
                    conn.contentLength.toLong()
                }.coerceAtLeast(0L)

                var downloadedBytes = 0L
                var lastEmitMs = 0L
                val buf = ByteArray(16 * 1024)

                conn.inputStream.use { input ->
                    FileOutputStream(partFile).use { output ->
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                            downloadedBytes += read
                            val now = System.currentTimeMillis()
                            if (now - lastEmitMs >= 180L) {
                                lastEmitMs = now
                                val pct = if (totalBytes > 0L) {
                                    ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                } else {
                                    0
                                }
                                notifyListeners("updateProgress", JSObject().apply {
                                    put("status", "downloading")
                                    put("percent", pct)
                                    put("downloadedBytes", downloadedBytes)
                                    put("totalBytes", totalBytes)
                                })
                            }
                        }
                        output.flush()
                    }
                }

                if (downloadedBytes < 512L * 1024L) {
                    throw Exception("下载的安装包不完整，请重试或前往浏览器下载")
                }

                if (apkFile.exists()) apkFile.delete()
                if (!partFile.renameTo(apkFile)) {
                    partFile.copyTo(apkFile, overwrite = true)
                    partFile.delete()
                }

                notifyListeners("updateProgress", JSObject().apply {
                    put("status", "installing")
                    put("percent", 100)
                    put("downloadedBytes", downloadedBytes)
                    put("totalBytes", if (totalBytes > 0L) totalBytes else downloadedBytes)
                    put("message", "正在拉起系统安装器…")
                })

                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(installIntent)
                call.resolve(JSObject().put("ok", true))
            } catch (e: Exception) {
                try {
                    if (partFile.exists()) partFile.delete()
                } catch (_: Exception) {
                }
                val msg = e.message ?: "下载更新失败"
                notifyListeners("updateProgress", JSObject().apply {
                    put("status", "error")
                    put("percent", 0)
                    put("downloadedBytes", 0L)
                    put("totalBytes", 0L)
                    put("message", msg)
                })
                call.resolve(JSObject().apply {
                    put("ok", false)
                    put("error", msg)
                })
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Exception) {
                }
            }
        }.apply {
            name = "FarLook-DownloadUpdate"
            isDaemon = true
        }.start()
    }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) {
        val url = call.getString("url") ?: return call.resolve()
        if (!url.startsWith("https://", ignoreCase = true)) {
            call.resolve()
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
        } catch (_: Exception) {
        }
        call.resolve()
    }

    @PluginMethod
    fun setManualPeerIp(call: PluginCall) {
        val ip = (call.getString("ip") ?: "").trim()
        val intent = Intent(context, EyeGuardService::class.java).apply {
            action = EyeGuardService.ACTION_SET_MANUAL_PEER_IP
            putExtra(EyeGuardService.EXTRA_MANUAL_PEER_IP, ip)
        }
        launchService(intent)
        call.resolve(JSObject().put("manualPeerIp", ip))
    }

    @PluginMethod
    fun pingLanSync(call: PluginCall) {
        launchService(Intent(context, EyeGuardService::class.java).setAction(EyeGuardService.ACTION_PING_LAN_SYNC))
        call.resolve()
    }

    private fun getCurrentVersionName(): String {
        return try {
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
            pkgInfo.versionName?.takeIf { it.isNotBlank() } ?: "2.2.0"
        } catch (_: Exception) {
            "2.2.0"
        }
    }

    private fun compareSemver(a: String, b: String): Int {
        fun parts(v: String): List<Int> =
            v.trim().removePrefix("v").removePrefix("V").substringBefore("-").split(".")
                .map { it.toIntOrNull() ?: 0 }
        val pa = parts(a)
        val pb = parts(b)
        val len = maxOf(pa.size, pb.size)
        for (i in 0 until len) {
            val na = pa.getOrElse(i) { 0 }
            val nb = pb.getOrElse(i) { 0 }
            if (na > nb) return 1
            if (na < nb) return -1
        }
        return 0
    }

    private fun openUrlFollowingRedirects(urlStr: String, accept: String? = null): HttpURLConnection {
        var current = urlStr
        repeat(8) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 12_000
                readTimeout = 25_000
                setRequestProperty("User-Agent", "FarLook-Android/${getCurrentVersionName()}")
                if (accept != null) setRequestProperty("Accept", accept)
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw Exception("Redirect missing Location header")
                current = URL(URL(current), loc).toString()
            } else {
                return conn
            }
        }
        throw Exception("Too many redirects")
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
