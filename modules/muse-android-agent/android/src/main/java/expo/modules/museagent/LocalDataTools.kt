package expo.modules.museagent

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.CallLog
import java.time.Instant

/**
 * Local reads that answer "who called me" and "which app should I open".
 *
 * Call log is only queried when the tool is invoked (never polled), and the
 * installed-app list is limited to launcher apps so it stays cheap.
 */
object LocalDataTools {

  private fun typeLabel(type: Int): String = when (type) {
    CallLog.Calls.INCOMING_TYPE -> "呼入"
    CallLog.Calls.OUTGOING_TYPE -> "呼出"
    CallLog.Calls.MISSED_TYPE -> "未接"
    CallLog.Calls.REJECTED_TYPE -> "已拒接"
    CallLog.Calls.BLOCKED_TYPE -> "已拦截"
    else -> "其他"
  }

  fun readCallLog(
    context: Context?,
    limit: Int,
    onlyMissed: Boolean,
  ): Map<String, Any?> {
    if (context == null) return mapOf("ok" to false, "message" to "原生上下文不可用", "items" to emptyList<Any>())
    if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
      return mapOf("ok" to false, "code" to "PERMISSION_REQUIRED", "items" to emptyList<Any>())
    }

    val capped = limit.coerceIn(1, 50)
    val projection = arrayOf(
      CallLog.Calls._ID,
      CallLog.Calls.NUMBER,
      CallLog.Calls.CACHED_NAME,
      CallLog.Calls.TYPE,
      CallLog.Calls.DATE,
      CallLog.Calls.DURATION,
    )
    val selection = if (onlyMissed) "${CallLog.Calls.TYPE} = ?" else null
    val selectionArgs = if (onlyMissed) arrayOf(CallLog.Calls.MISSED_TYPE.toString()) else null
    val items = mutableListOf<Map<String, Any?>>()

    try {
      context.contentResolver.query(
        CallLog.Calls.CONTENT_URI,
        projection,
        selection,
        selectionArgs,
        "${CallLog.Calls.DATE} DESC",
      )?.use { cursor ->
        while (cursor.moveToNext() && items.size < capped) {
          val date = cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DATE))
          items.add(
            mapOf(
              "number" to cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)),
              "name" to cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)),
              "type" to typeLabel(cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE))),
              "at" to Instant.ofEpochMilli(date).toString(),
              "durationSec" to cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)),
            ),
          )
        }
      }
    } catch (error: Throwable) {
      return mapOf("ok" to false, "message" to (error.message ?: "读取通话记录失败"), "items" to emptyList<Any>())
    }

    return mapOf("ok" to true, "items" to items)
  }

  fun listInstalledApps(context: Context?, query: String?): Map<String, Any?> {
    if (context == null) return mapOf("ok" to false, "message" to "原生上下文不可用", "items" to emptyList<Any>())
    val pm = context.packageManager
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val resolved = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0))
      } else {
        pm.queryIntentActivities(intent, 0)
      }
    } catch (error: Throwable) {
      return mapOf("ok" to false, "message" to (error.message ?: "读取应用列表失败"), "items" to emptyList<Any>())
    }

    val needle = query?.trim()?.lowercase().orEmpty()
    val items = resolved
      .mapNotNull { info ->
        val packageName = info.activityInfo.packageName
        val label = info.loadLabel(pm).toString()
        if (needle.isNotEmpty() &&
          !label.lowercase().contains(needle) &&
          !packageName.lowercase().contains(needle)
        ) {
          null
        } else {
          mapOf("label" to label, "packageName" to packageName)
        }
      }
      .distinctBy { it["packageName"] }
      .sortedBy { it["label"] as String }
      .take(60)

    return mapOf("ok" to true, "items" to items)
  }
}
