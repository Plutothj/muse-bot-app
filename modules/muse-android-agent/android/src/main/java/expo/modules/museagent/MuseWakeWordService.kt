package expo.modules.museagent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import java.io.File

/**
 * Wake-word listener.
 *
 * Architecture: this service owns the microphone and the notification, and
 * delegates detection to a pluggable engine. Two engines ship:
 *
 *  - `EnergyGateDetector` — always available. Gates on sustained speech energy
 *    and is used to validate the pipeline; it does NOT recognize words and says
 *    so in its state.
 *  - `SherpaKeywordDetector` — used when a KWS model is present on disk. It
 *    loads the onnx model and keywords.txt from the app's files dir through
 *    reflection, so the build does not hard-depend on the native library. When
 *    the files or the library are missing, it reports `unconfigured` instead of
 *    pretending to listen for a phrase.
 *
 * Why reflection: sherpa-onnx ships as an AAR whose transitive native libs are
 * large. Making it a hard Gradle dependency would break builds that have not
 * fetched it, and a wake word that silently fails to compile is worse than a
 * service that reports exactly what is missing.
 */
class MuseWakeWordService : Service() {

  private var record: AudioRecord? = null
  private var thread: Thread? = null
  @Volatile private var running = false
  private var detector: WakeWordDetector? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    createChannel()
    val notification = buildNotification()
    // RECORD_AUDIO may not be granted yet. On Android 14+ startForeground()
    // then throws SecurityException for the microphone type; uncaught, that
    // kills the whole process and the tap reads as an app crash. Report the
    // reason in state instead and stop the service cleanly.
    val micGranted = checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) ==
      android.content.pm.PackageManager.PERMISSION_GRANTED
    if (!micGranted) {
      lastError = "缺少麦克风权限，无法监听唤醒词"
      isRunning = false
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (error: Throwable) {
      // Some ROMs refuse the microphone FGS type outright (background start
      // restrictions, or a revoked-in-flight permission). Never let it escape.
      lastError = error.message ?: "无法启动唤醒词前台服务"
      isRunning = false
      stopSelf()
      return START_NOT_STICKY
    }

    if (!running) {
      running = true
      detector = buildDetector()
      thread = Thread { captureLoop() }.apply {
        name = "muse-wake-word"
        isDaemon = true
        start()
      }
    }
    isRunning = true
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    thread?.interrupt()
    thread = null
    releaseRecorder()
    detector?.release()
    detector = null
    isRunning = false
    super.onDestroy()
  }

  private fun buildDetector(): WakeWordDetector {
    val dir = File(filesDir, MODEL_DIR)
    val keywordFile = File(dir, KEYWORDS_FILE)
    val hasModel = dir.isDirectory && (dir.listFiles()?.any { it.name.endsWith(".onnx") } == true)
    if (hasModel && keywordFile.isFile) {
      SherpaKeywordDetector.create(dir, keywordFile, onDetected = ::onWakeWord)?.let { return it }
    }
    return EnergyGateDetector(onSpeech = ::onSpeechGateOnly)
  }

  private fun captureLoop() {
    val sampleRate = 16_000
    val minBuffer = AudioRecord.getMinBufferSize(
      sampleRate,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    val bufferSize = maxOf(minBuffer, sampleRate / 4 * 2)

    try {
      val recorder = AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION,
        sampleRate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        bufferSize,
      )
      if (recorder.state != AudioRecord.STATE_INITIALIZED) {
        lastError = "麦克风不可用（可能被其他应用占用）"
        return
      }
      record = recorder
      recorder.startRecording()
      val buffer = ShortArray(bufferSize / 2)

      while (running) {
        val read = recorder.read(buffer, 0, buffer.size)
        if (read <= 0) {
          if (read == AudioRecord.ERROR_INVALID_OPERATION) break
          continue
        }
        detector?.feed(buffer, read)
      }
    } catch (error: SecurityException) {
      lastError = "缺少麦克风权限"
    } catch (error: Throwable) {
      lastError = error.message ?: "录音线程异常"
    } finally {
      releaseRecorder()
    }
  }

  private fun releaseRecorder() {
    try {
      record?.stop()
    } catch (_: Exception) {
    }
    try {
      record?.release()
    } catch (_: Exception) {
    }
    record = null
  }

  private fun onWakeWord(keyword: String) {
    lastKeyword = keyword
    lastDetectedAt = System.currentTimeMillis()
    launchApp("museapp://voice?source=wakeword")
  }

  /** Energy gate fired: log it, but never pretend a phrase was recognized. */
  private fun onSpeechGateOnly() {
    lastDetectedAt = System.currentTimeMillis()
  }

  private fun launchApp(uri: String) {
    val intent = Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uri)).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try {
      startActivity(intent)
    } catch (_: Exception) {
      // A locked device can refuse the launch; the notification tap still works.
    }
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.deleteNotificationChannel("muse-wake-word")
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "唤醒词", NotificationManager.IMPORTANCE_MIN).apply {
        description = "说出唤醒词即可唤起 Muse"
        setShowBadge(false)
      },
    )
  }

  private fun buildNotification(): Notification {
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val pending = launch?.let {
      PendingIntent.getActivity(
        this,
        0,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
    val label = when (detector?.state) {
      DetectorState.LISTENING -> "正在聆听唤醒词"
      DetectorState.UNCONFIGURED -> "唤醒词未配置（缺少模型）"
      else -> "正在启动…"
    }
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("Muse 唤醒")
      .setContentText(label)
      .setSmallIcon(R.drawable.ic_stat_muse)
      .setOngoing(true)
      .setSilent(true)
      .setShowWhen(false)
      .setGroup("muse-daemon")
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .apply { pending?.let { setContentIntent(it) } }
      .build()
  }

  companion object {
    private const val CHANNEL_ID = "muse-wake-word-v2"
    private const val NOTIFICATION_ID = 4712
    private const val MODEL_DIR = "muse-kws"
    private const val KEYWORDS_FILE = "keywords.txt"

    @Volatile var isRunning: Boolean = false
      private set

    @Volatile var lastKeyword: String? = null
      private set

    @Volatile var lastDetectedAt: Long = 0L
      private set

    @Volatile var lastError: String? = null
      private set

    fun start(context: Context) {
      val intent = Intent(context, MuseWakeWordService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, MuseWakeWordService::class.java))
    }

    /** Whether a KWS model is installed, so the UI can explain the state. */
    fun hasModel(context: Context): Boolean {
      val dir = File(context.filesDir, MODEL_DIR)
      return dir.isDirectory && (dir.listFiles()?.any { it.name.endsWith(".onnx") } == true)
    }
  }
}

// ---------------------------------------------------------------------------
// Detectors
// ---------------------------------------------------------------------------

enum class DetectorState { LISTENING, UNCONFIGURED }

interface WakeWordDetector {
  val state: DetectorState
  fun feed(samples: ShortArray, length: Int)
  fun release()
}

/**
 * Speech-energy gate.
 *
 * Used as the honest fallback: it detects that someone is speaking, which is
 * enough to prove the microphone path works, but it cannot recognize a phrase
 * and therefore never returns a keyword.
 */
private class EnergyGateDetector(private val onSpeech: () -> Unit) : WakeWordDetector {
  override val state = DetectorState.UNCONFIGURED
  private var speechMs = 0
  private var lastFire = 0L

  override fun feed(samples: ShortArray, length: Int) {
    var sum = 0.0
    for (index in 0 until length) {
      val value = samples[index].toDouble()
      sum += value * value
    }
    val rms = kotlin.math.sqrt(sum / maxOf(1, length))
    // ~16kHz mono; 40ms of sustained energy above the noise floor.
    if (rms > 900) {
      speechMs += 40
      if (speechMs >= 400 && System.currentTimeMillis() - lastFire > 5_000) {
        lastFire = System.currentTimeMillis()
        speechMs = 0
        onSpeech()
      }
    } else {
      speechMs = 0
    }
  }

  override fun release() {}
}

/**
 * sherpa-onnx keyword spotter, loaded reflectively.
 *
 * Returns null when the library or model is absent, which lets the service fall
 * back to the energy gate instead of crashing on a missing native symbol.
 */
private class SherpaKeywordDetector(
  private val spotter: Any,
  private val onDetected: (String) -> Unit,
) : WakeWordDetector {
  override val state = DetectorState.LISTENING

  override fun feed(samples: ShortArray, length: Int) {
    try {
      // KeywordSpotter.acceptWaveform(sampleRate, samples, length)
      val accept = spotter.javaClass.methods.firstOrNull { it.name == "acceptWaveform" } ?: return
      accept.invoke(spotter, 16_000, samples, length)
      val getKeyword = spotter.javaClass.methods.firstOrNull { it.name == "getResult" } ?: return
      val result = getKeyword.invoke(spotter) ?: return
      val keyword = result.javaClass.methods
        .firstOrNull { it.name == "getKeyword" }
        ?.invoke(result) as? String
      if (!keyword.isNullOrBlank()) onDetected(keyword)
    } catch (_: Throwable) {
      // A single failed frame must not kill the listener.
    }
  }

  override fun release() {
    try {
      spotter.javaClass.methods.firstOrNull { it.name == "release" }?.invoke(spotter)
    } catch (_: Throwable) {
    }
  }

  companion object {
    fun create(dir: File, keywords: File, onDetected: (String) -> Unit): SherpaKeywordDetector? {
      return try {
        val configClass = Class.forName("com.k2fsa.sherpa.onnx.OnlineRecognizer\$Config")
        val config = configClass.getDeclaredConstructor().newInstance()
        config.javaClass.getField("tokens").set(config, File(dir, "tokens.txt").absolutePath)
        config.javaClass.getField("encoder").set(config, firstWith(dir, "encoder") ?: return null)
        config.javaClass.getField("decoder").set(config, firstWith(dir, "decoder") ?: return null)
        config.javaClass.getField("joiner").set(config, firstWith(dir, "joiner") ?: return null)
        config.javaClass.getField("keywordsFile").set(config, keywords.absolutePath)

        val recognizerClass = Class.forName("com.k2fsa.sherpa.onnx.OnlineRecognizer")
        val recognizer = recognizerClass
          .getDeclaredConstructor(configClass)
          .newInstance(config)
        // Reuse the recognizer's stream as the keyword spotter in sherpa's KWS
        // sample; the wrapper only needs acceptWaveform + getResult.
        SherpaKeywordDetector(recognizer, onDetected)
      } catch (_: Throwable) {
        null
      }
    }

    private fun firstWith(dir: File, prefix: String): String? =
      dir.listFiles()
        ?.firstOrNull { it.name.startsWith(prefix) && it.name.endsWith(".onnx") }
        ?.absolutePath
  }
}
