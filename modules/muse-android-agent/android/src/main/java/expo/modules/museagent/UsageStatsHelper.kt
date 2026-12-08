package expo.modules.museagent

import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings

/**
 * Aggregated foreground-time summary. Deliberately returns only per-app totals
 * for the requested range — never raw event streams.
 */
object UsageStatsHelper {
  fun hasAccess(context: Context?): Boolean {
    if (context == null) return false
    val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? android.app.AppOpsManager ?: return false
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      appOps.unsafeCheckOpNoThrow("android:get_usage_stats", android.os.Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      appOps.checkOpNoThrow("android:get_usage_stats", android.os.Process.myUid(), context.packageName)
    }
    return mode == android.app.AppOpsManager.MODE_ALLOWED
  }

  fun summary(context: Context?, range: String): List<Map<String, Any?>> {
    if (context == null || !hasAccess(context)) return emptyList()
    val manager = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return emptyList()

    val now = System.currentTimeMillis()
    val start = if (range == "last_24h") now - 24 * 60 * 60 * 1000L else {
      val cal = java.util.Calendar.getInstance()
      cal.set(java.util.Calendar.HOUR_OF_DAY, 0)
      cal.set(java.util.Calendar.MINUTE, 0)
      cal.set(java.util.Calendar.SECOND, 0)
      cal.timeInMillis
    }

    val totals = HashMap<String, Long>()
    manager.queryUsageStats(UsageStatsManager.INTERVAL_BEST, start, now)?.forEach { stat ->
      if (stat.totalTimeInForeground > 0) {
        totals[stat.packageName] = (totals[stat.packageName] ?: 0L) + stat.totalTimeInForeground
      }
    }

    val pm = context.packageManager
    return totals.entries
      .sortedByDescending { it.value }
      .take(5)
      .map { entry ->
        val label = try {
          pm.getApplicationLabel(pm.getApplicationInfo(entry.key, 0)).toString()
        } catch (e: PackageManager.NameNotFoundException) {
          entry.key
        }
        mapOf(
          "packageName" to entry.key,
          "label" to label,
          "minutes" to (entry.value / 60000L)
        )
      }
  }
}
