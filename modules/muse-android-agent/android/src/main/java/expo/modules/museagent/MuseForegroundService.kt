package expo.modules.museagent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Keeps the process alive while the app is in the background.
 *
 * The device WebSocket is the only realtime channel between the phone and the
 * cloud — an approval card or a proactive message pushed while the app is
 * backgrounded would otherwise wait until the next foreground. Android kills a
 * backgrounded process holding a socket, so a foreground service is the only
 * supported way to keep it.
 *
 * The notification is deliberately low-importance and persistent: it is the
 * user-visible price of "Muse is listening for tasks", and hiding it would be
 * both impossible (Android requires a visible notification) and dishonest.
 */
class MuseForegroundService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Muse 正在后台待命"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: "任务与提醒会随时到达"
    createChannel()
    val notification = buildNotification(title, text)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      // dataSync is the type that matches "keep a connection alive to receive
      // work", and it has no runtime permission requirement on modern Android.
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    isRunning = true
    return START_STICKY
  }

  override fun onDestroy() {
    super.onDestroy()
    isRunning = false
    // Nothing to unwind: the socket itself lives in JS and reconnects on resume.
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.deleteNotificationChannel("muse-background")
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "后台待命",
      // MIN: keeps ForegroundService alive in the minimized shade section without adding a status bar icon.
      NotificationManager.IMPORTANCE_MIN,
    ).apply {
      description = "保持与云端的实时连接，接收任务与提醒"
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }

  private fun buildNotification(title: String, text: String): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
    val pendingIntent = launchIntent?.let {
      PendingIntent.getActivity(
        this,
        0,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(title)
      .setContentText(text)
      .setSmallIcon(R.drawable.ic_stat_muse)
      .setOngoing(true)
      .setSilent(true)
      .setShowWhen(false)
      .setGroup("muse-daemon")
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .apply { pendingIntent?.let { setContentIntent(it) } }
      .build()
  }

  companion object {
    private const val CHANNEL_ID = "muse-background-v2"
    private const val NOTIFICATION_ID = 4711
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_TEXT = "text"

    /** Read by the JS bridge; the service is only started through this module. */
    @Volatile
    var isRunning: Boolean = false
      private set

    fun start(context: Context, title: String?, text: String?) {
      val intent = Intent(context, MuseForegroundService::class.java).apply {
        putExtra(EXTRA_TITLE, title)
        putExtra(EXTRA_TEXT, text)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, MuseForegroundService::class.java))
    }
  }
}
