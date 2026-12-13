package com.antieye.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * 线程安全的本地离线用眼数据持久化存储：
 * 外出断连期间记录所有亮屏→息屏区间（activity_segments）与休息动作（events），
 * 回家连上 Wi-Fi 后一次性批量同步至 POST /api/v1/sync/batch 并清空。
 */
class OfflineStore(context: Context) {
    private val file = File(context.filesDir, "anti_eye_offline_queue.json")
    private val lock = Any()

    private fun loadRootLocked(): JSONObject {
        if (!file.exists()) {
            return JSONObject().apply {
                put("segments", JSONArray())
                put("events", JSONArray())
            }
        }
        return try {
            val obj = JSONObject(file.readText())
            if (!obj.has("segments")) obj.put("segments", JSONArray())
            if (!obj.has("events")) obj.put("events", JSONArray())
            obj
        } catch (_: Exception) {
            JSONObject().apply {
                put("segments", JSONArray())
                put("events", JSONArray())
            }
        }
    }

    private fun saveRootLocked(root: JSONObject) {
        try {
            file.writeText(root.toString())
        } catch (_: Exception) {
        }
    }

    fun addSegment(deviceId: String, startedAtMs: Long, endedAtMs: Long) {
        if (endedAtMs <= startedAtMs + 3_000L) return
        synchronized(lock) {
            val root = loadRootLocked()
            val arr = root.getJSONArray("segments")
            arr.put(JSONObject().apply {
                put("id", "and_seg_${UUID.randomUUID().toString().take(12)}")
                put("deviceId", deviceId)
                put("platform", "android")
                put("startedAtMs", startedAtMs)
                put("endedAtMs", endedAtMs)
                put("source", "offline_sync")
            })
            while (arr.length() > 500) {
                arr.remove(0)
            }
            saveRootLocked(root)
        }
    }

    fun addBreakEvent(
        deviceId: String,
        deviceName: String,
        action: String,
        snoozeSec: Int?,
        tsMs: Long,
    ) {
        synchronized(lock) {
            val root = loadRootLocked()
            val arr = root.getJSONArray("events")
            arr.put(JSONObject().apply {
                put("eventId", "and_off_${UUID.randomUUID().toString().take(12)}")
                put("type", "break.action")
                put("deviceId", deviceId)
                put("deviceName", deviceName)
                put("platform", "android")
                put("action", action)
                if (snoozeSec != null) put("snoozeSec", snoozeSec)
                put("clientTsMs", tsMs)
            })
            while (arr.length() > 500) {
                arr.remove(0)
            }
            saveRootLocked(root)
        }
    }

    fun snapshotPayload(): JSONObject? {
        synchronized(lock) {
            val root = loadRootLocked()
            val segs = root.getJSONArray("segments")
            val evs = root.getJSONArray("events")
            if (segs.length() == 0 && evs.length() == 0) return null
            return JSONObject().apply {
                put("segments", segs)
                put("events", evs)
            }
        }
    }

    fun clearAll() {
        synchronized(lock) {
            if (file.exists()) {
                file.delete()
            }
        }
    }

    fun getCounts(): Pair<Int, Int> {
        synchronized(lock) {
            val root = loadRootLocked()
            return Pair(
                root.getJSONArray("segments").length(),
                root.getJSONArray("events").length(),
            )
        }
    }
}
