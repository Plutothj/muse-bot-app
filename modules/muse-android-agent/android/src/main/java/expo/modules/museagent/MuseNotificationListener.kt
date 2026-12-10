package expo.modules.museagent

import android.app.Notification
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.concurrent.ConcurrentHashMap

data class ReplyActionHolder(val action: Notification.Action, val at: Long)

/**
 * Passive notification listener. Caches RemoteInput reply actions so the agent
 * can reply without opening the target app. Handles expire after 30 minutes.
 */
class MuseNotificationListener : NotificationListenerService() {
  companion object {
    private const val TTL_MS = 30 * 60 * 1000L
    private const val MAX_RECENT = 40
    private val pendingReplies = ConcurrentHashMap<String, ReplyActionHolder>()
    private val previews = ConcurrentHashMap<String, Map<String, Any?>>()
    /** Every recent notification, replyable or not, for local L0 extraction. */
    private val recent = ConcurrentHashMap<String, Map<String, Any?>>()

    /**
     * Application context captured when the service is created.
     * `applicationContext` is an instance property, so the companion object
     * (where the static helpers live) cannot reach it directly.
     */
    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var isBound: Boolean = false

    fun isEnabled(context: Context?): Boolean {
      if (context == null) return false
      val flat = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
      val prefix = "${context.packageName}/"
      return flat.split(':').any { it.startsWith(prefix) }
    }

    fun getState(context: Context?): Map<String, Any?> {
      val settingsEnabled = isEnabled(context)
      val sorted = listRecent()
      val newest = sorted.firstOrNull()
      return mapOf(
        "settingsEnabled" to settingsEnabled,
        "serviceBound" to (isBound && appContext != null),
        "recentCount" to recent.size,
        "replyableCount" to previews.size,
        "latestApp" to (newest?.get("app") as? String),
        "latestPostedAt" to (newest?.get("postedAt") as? Long),
      )
    }

    fun listReplyable(): List<Map<String, Any?>> = previews.values.toList()

    /**
     * Recent notifications, newest first. The payload stays in this process;
     * the JS layer extracts L0 fields into local SQLite and never uploads the
     * raw text.
     */
    fun listRecent(): List<Map<String, Any?>> =
      recent.values.sortedByDescending { it["postedAt"] as? Long ?: 0L }

    private fun rememberRecent(
      key: String,
      app: String,
      title: String,
      text: String,
      postedAt: Long,
      ongoing: Boolean,
    ) {
      if (title.isBlank() && text.isBlank()) return
      recent[key] = mapOf(
        "key" to key,
        "app" to app,
        "title" to title,
        "text" to text,
        "postedAt" to postedAt,
        "ongoing" to ongoing,
      )

      val cutoff = System.currentTimeMillis() - TTL_MS
      recent.entries.removeIf { (it.value["postedAt"] as? Long ?: 0L) < cutoff }
      if (recent.size > MAX_RECENT) {
        recent.entries
          .sortedBy { it.value["postedAt"] as? Long ?: 0L }
          .take(recent.size - MAX_RECENT)
          .forEach { recent.remove(it.key) }
      }
    }

    fun reply(key: String, text: String): Boolean {
      val holder = pendingReplies[key] ?: return false
      if (System.currentTimeMillis() - holder.at > TTL_MS) {
        pendingReplies.remove(key)
        return false
      }
      val action = holder.action
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false

      // OTP / verification codes must never be auto-replied or uploaded.
      if (Regex("(验证码|OTP|登录码|verification code)", RegexOption.IGNORE_CASE)
          .containsMatchIn(text)) return false

      val context = appContext ?: return false
      val intent = Intent()
      val bundle = android.os.Bundle()
      val inputs = action.remoteInputs ?: return false
      for (input in inputs) bundle.putCharSequence(input.resultKey, text)
      RemoteInput.addResultsToIntent(inputs, intent, bundle)
      return try {
        action.actionIntent.send(context, 0, intent)
        pendingReplies.remove(key)
        true
      } catch (e: Exception) {
        false
      }
    }

    private fun matchesOtp(text: String?): Boolean {
      if (text == null) return false
      return Regex("(验证码|OTP|登录码|verification code)", RegexOption.IGNORE_CASE).containsMatchIn(text)
    }
  }

  override fun onListenerConnected() {
    super.onListenerConnected()
    // Cache the app context so the static reply() helper can send intents.
    appContext = applicationContext
    isBound = true
  }

  override fun onListenerDisconnected() {
    isBound = false
    super.onListenerDisconnected()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    // Entry-level noise filter (v2 spec 3.3): Muse's own notice, ongoing
    // services and One UI chrome never reach L0 or wake the local SLM.
    if (MuseNotificationFilter.shouldIgnore(sbn, packageName)) return
    val notification = sbn.notification ?: return
    val key = sbn.key ?: return
    val title = notification.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
    val text = notification.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    // Keep every notification for the local L0 extractor, including OTPs. This
    // cache is process memory only; the raw text is never sent upstream.
    rememberRecent(
      key = key,
      app = sbn.packageName ?: "",
      title = title,
      text = text ?: "",
      postedAt = sbn.postTime,
      ongoing = sbn.isOngoing || (notification.flags and Notification.FLAG_ONGOING_EVENT) != 0,
    )

    val actions = notification.actions ?: return
    val replyAction = actions.firstOrNull { action ->
      action.remoteInputs?.isNotEmpty() == true
    } ?: return

    // Drop one-time codes from the reply cache: they must never be auto-replied.
    if (matchesOtp(text)) return

    pendingReplies[key] = ReplyActionHolder(replyAction, System.currentTimeMillis())

    previews[key] = mapOf(
      "key" to key,
      "sender" to title,
      "app" to (sbn.packageName ?: ""),
      "preview" to (text ?: ""),
      "canReply" to true
    )

    // Expire stale handles.
    val now = System.currentTimeMillis()
    pendingReplies.entries.removeIf { now - it.value.at > TTL_MS }
    previews.keys.retainAll(pendingReplies.keys)
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification) {
    val key = sbn.key ?: return
    pendingReplies.remove(key)
    previews.remove(key)
  }
}
