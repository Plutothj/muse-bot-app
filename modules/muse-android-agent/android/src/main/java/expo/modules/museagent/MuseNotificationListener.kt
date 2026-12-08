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
    private val pendingReplies = ConcurrentHashMap<String, ReplyActionHolder>()
    private val previews = ConcurrentHashMap<String, Map<String, Any?>>()

    /**
     * Application context captured when the service is created.
     * `applicationContext` is an instance property, so the companion object
     * (where the static helpers live) cannot reach it directly.
     */
    @Volatile
    private var appContext: Context? = null

    fun isEnabled(context: Context?): Boolean {
      if (context == null) return false
      val flat = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
      return flat.contains(context.packageName)
    }

    fun listReplyable(): List<Map<String, Any?>> = previews.values.toList()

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
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val notification = sbn.notification ?: return
    val actions = notification.actions ?: return

    val replyAction = actions.firstOrNull { action ->
      action.remoteInputs?.isNotEmpty() == true
    } ?: return

    val title = notification.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
    val text = notification.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    // Drop one-time codes entirely: never cached, never reported upstream.
    if (matchesOtp(text)) return

    val key = sbn.key ?: return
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
