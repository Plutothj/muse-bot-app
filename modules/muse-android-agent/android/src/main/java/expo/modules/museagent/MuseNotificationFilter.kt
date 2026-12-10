package expo.modules.museagent

import android.app.Notification
import android.service.notification.StatusBarNotification

/**
 * Entry-level noise filter for MuseNotificationListener (Section 3.3 of v2 spec).
 *
 * Drops Muse's own foreground/proactive notifications, ongoing system services,
 * and noisy Samsung One UI / Android SystemUI notifications before they ever
 * reach JS or wake up the on-device SLM.
 *
 * Usage inside MuseNotificationListener.onNotificationPosted(sbn):
 *   if (MuseNotificationFilter.shouldIgnore(sbn, packageName)) return
 */
object MuseNotificationFilter {
  private val IGNORED_PACKAGES = setOf(
    "android",
    "com.android.systemui",
    "com.samsung.android.app.cocktailbarservice",
    "com.samsung.android.app.smartcapture",
    "com.samsung.android.lool",
    "com.sec.android.app.launcher",
  )

  private val IGNORED_TITLE_OR_TEXT_REGEX = Regex(
    "(Edge lighting|屏幕截图已保存|截图已保存|正在后台待命|正在后台运行|正在通过 USB 充电|正在充电|电池保护)",
    RegexOption.IGNORE_CASE,
  )

  fun shouldIgnore(sbn: StatusBarNotification, selfPackageName: String): Boolean {
    val pkg = sbn.packageName ?: return true

    // 1. Never feed Muse's own notifications back into the local AI loop.
    if (pkg == selfPackageName || pkg == "com.anonymous.museapp") return true

    // 2. Skip noisy system packages.
    if (pkg in IGNORED_PACKAGES) return true

    val notification = sbn.notification ?: return true
    val flags = notification.flags

    // 3. Skip ongoing / foreground-service / group-summary container notifications.
    if (sbn.isOngoing) return true
    if ((flags and Notification.FLAG_FOREGROUND_SERVICE) != 0) return true
    if ((flags and Notification.FLAG_GROUP_SUMMARY) != 0) return true

    val extras = notification.extras
    val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
    if (title.isBlank() && text.isBlank()) return true

    // 4. Skip known Samsung / Android transient UI notices.
    if (IGNORED_TITLE_OR_TEXT_REGEX.containsMatchIn("$title $text")) return true

    return false
  }
}