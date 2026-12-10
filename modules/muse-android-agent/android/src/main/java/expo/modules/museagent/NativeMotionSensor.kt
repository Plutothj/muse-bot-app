package expo.modules.museagent

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import expo.modules.kotlin.Promise
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Ultra-low-power Android hardware Sensor Hub motion & posture sensing.
 *
 * Strictly obeys the battery red line:
 *  - NEVER polls raw `TYPE_ACCELEROMETER` in the background.
 *  - Uses the dedicated hardware coprocessor `TYPE_STEP_COUNTER` (60s batch
 *    latency) so steps are tracked across screen-off/background periods at
 *    near-zero battery cost.
 *  - Uses one-shot `TYPE_SIGNIFICANT_MOTION` (silicon motion trigger) to wake
 *    state transitions without continuous sensor wake locks.
 *  - Offers an explicit, short (~1.2s) foreground-only posture burst using
 *    `TYPE_ACCELEROMETER` ONLY while the screen is interactive & app requests a
 *    snapshot, immediately unregistering the listener when the burst completes.
 */
object NativeMotionSensor {

  @Volatile
  private var stepListener: SensorEventListener? = null

  @Volatile
  private var sensorManager: SensorManager? = null

  @Volatile
  private var totalStepsSinceBoot: Double = -1.0

  @Volatile
  private var lastStepEventAtMs: Long = 0L

  @Volatile
  private var recentStepSamples: MutableList<Pair<Long, Double>> = mutableListOf()

  @Volatile
  private var lastSignificantMotionAtMs: Long = 0L

  @Volatile
  private var significantMotionArmed: Boolean = false

  private fun hasActivityRecognition(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return true
    return context.checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) ==
      PackageManager.PERMISSION_GRANTED
  }

  /** Starts hardware-batched step counter + one-shot significant motion trigger. */
  fun startMotionMonitor(
    context: Context?,
    onStateChange: (Map<String, Any?>) -> Unit,
  ): Boolean {
    if (context == null || !hasActivityRecognition(context)) return false
    val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return false

    stopMotionMonitor()
    sensorManager = manager

    val stepSensor = manager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
    var started = false
    if (stepSensor != null) {
      val listener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent) {
          val raw = event.values.firstOrNull()?.toDouble() ?: return
          val now = System.currentTimeMillis()
          totalStepsSinceBoot = raw
          lastStepEventAtMs = now
          synchronized(recentStepSamples) {
            recentStepSamples.add(now to raw)
            // Retain last 5 minutes for cadence estimation.
            val cutoff = now - 5 * 60_000L
            while (recentStepSamples.isNotEmpty() && recentStepSamples.first().first < cutoff) {
              recentStepSamples.removeAt(0)
            }
          }
          onStateChange(getMotionSnapshot(context))
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
      }
      // Hardware FIFO batching (60s latency) keeps CPU asleep.
      started = manager.registerListener(
        listener,
        stepSensor,
        SensorManager.SENSOR_DELAY_NORMAL,
        60_000_000,
      )
      if (started) {
        stepListener = listener
        try {
          manager.flush(listener)
        } catch (_: Throwable) {
        }
      }
    }

    armSignificantMotion(context, manager, onStateChange)
    return started || significantMotionArmed
  }

  private fun armSignificantMotion(
    context: Context,
    manager: SensorManager,
    onStateChange: (Map<String, Any?>) -> Unit,
  ) {
    val triggerSensor = manager.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION) ?: return
    val triggerListener = object : TriggerEventListener() {
      override fun onTrigger(event: TriggerEvent?) {
        significantMotionArmed = false
        lastSignificantMotionAtMs = System.currentTimeMillis()
        onStateChange(getMotionSnapshot(context))
        // Re-arm lazily after a 2-minute quiet cooldown to avoid churn.
        Handler(Looper.getMainLooper()).postDelayed({
          val mgr = sensorManager
          if (mgr != null && stepListener != null) {
            armSignificantMotion(context, mgr, onStateChange)
          }
        }, 120_000L)
      }
    }
    try {
      significantMotionArmed = manager.requestTriggerSensor(triggerListener, triggerSensor)
    } catch (_: Throwable) {
      significantMotionArmed = false
    }
  }

  fun stopMotionMonitor() {
    val listener = stepListener
    val manager = sensorManager
    stepListener = null
    significantMotionArmed = false
    if (listener != null && manager != null) {
      try {
        manager.unregisterListener(listener)
      } catch (_: Throwable) {
      }
    }
  }

  /** Computes current steps/min cadence from the last 60-90s of hardware samples. */
  private fun estimateCadencePerMin(now: Long = System.currentTimeMillis()): Double {
    synchronized(recentStepSamples) {
      if (recentStepSamples.size < 2) return 0.0
      val latest = recentStepSamples.last()
      // If no steps arrived in the last 45s, the user stopped stepping.
      if (now - latest.first > 45_000L) return 0.0
      val windowStart = now - 90_000L
      val earliest = recentStepSamples.firstOrNull { it.first >= windowStart } ?: recentStepSamples.first()
      val deltaSteps = (latest.second - earliest.second).coerceAtLeast(0.0)
      val dtSeconds = ((latest.first - earliest.first) / 1000.0).coerceAtLeast(5.0)
      return (deltaSteps / dtSeconds) * 60.0
    }
  }

  /** Reads current audio output device (speaker / headphones / bluetooth / car). */
  @SuppressLint("InlinedApi")
  fun detectAudioOutput(context: Context?): String {
    if (context == null) return "speaker"
    return try {
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return "speaker"
      val outputs = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      for (device in outputs) {
        when (device.type) {
          AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
          AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
          AudioDeviceInfo.TYPE_BLE_HEADSET,
          AudioDeviceInfo.TYPE_BLE_SPEAKER -> {
            val name = device.productName?.toString()?.lowercase() ?: ""
            if (name.contains("car") || name.contains("auto") || name.contains("byd") ||
              name.contains("tesla") || name.contains("bmw") || name.contains("audi") ||
              name.contains("benz") || name.contains("理想") || name.contains("蔚来") ||
              name.contains("小鹏") || name.contains("华为车") || name.contains("车机")
            ) {
              return "car_bluetooth"
            }
            return "bluetooth"
          }
          AudioDeviceInfo.TYPE_WIRED_HEADSET,
          AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
          AudioDeviceInfo.TYPE_USB_HEADSET -> return "headphones"
        }
      }
      "speaker"
    } catch (_: Throwable) {
      "speaker"
    }
  }

  private fun hasBodySensors(context: Context): Boolean {
    return context.checkSelfPermission(Manifest.permission.BODY_SENSORS) ==
      PackageManager.PERMISSION_GRANTED
  }

  fun getMotionSnapshot(context: Context?): Map<String, Any?> {
    val now = System.currentTimeMillis()
    val manager = context?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    val power = context?.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val cadence = estimateCadencePerMin(now)
    val activity = when {
      cadence >= 130.0 -> "running"
      cadence >= 18.0 -> "walking"
      else -> "stationary"
    }
    val hasHeartRate = manager?.getDefaultSensor(Sensor.TYPE_HEART_RATE) != null
    return mapOf(
      "hasStepCounter" to (manager?.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null),
      "hasSignificantMotion" to (manager?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION) != null),
      "hasAccelerometer" to (manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) != null),
      "hasHeartRateSensor" to hasHeartRate,
      "permissionGranted" to (context?.let { hasActivityRecognition(it) } ?: false),
      "bodySensorsGranted" to (context?.let { hasBodySensors(it) } ?: false),
      "monitoring" to (stepListener != null),
      "totalStepsSinceBoot" to (if (totalStepsSinceBoot >= 0) totalStepsSinceBoot else null),
      "uptimeMs" to SystemClock.elapsedRealtime(),
      "cadencePerMin" to Math.round(cadence * 10.0) / 10.0,
      "inferredActivity" to activity,
      "lastStepAt" to (if (lastStepEventAtMs > 0) lastStepEventAtMs else null),
      "lastSignificantMotionAt" to (if (lastSignificantMotionAtMs > 0) lastSignificantMotionAtMs else null),
      "audioOutput" to detectAudioOutput(context),
      "screenInteractive" to (power?.isInteractive ?: true),
    )
  }

  /**
   * Optional on-demand single heart-rate sample (up to ~6s) when the device
   * actually has `Sensor.TYPE_HEART_RATE` and `BODY_SENSORS` is granted.
   */
  fun sampleHeartRate(context: Context?, promise: Promise) {
    if (context == null) {
      promise.resolve(mapOf("ok" to false, "reason" to "unavailable"))
      return
    }
    if (!hasBodySensors(context)) {
      promise.resolve(mapOf("ok" to false, "reason" to "permission_denied"))
      return
    }
    val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    val hrSensor = manager?.getDefaultSensor(Sensor.TYPE_HEART_RATE)
    if (manager == null || hrSensor == null) {
      promise.resolve(mapOf("ok" to false, "reason" to "no_sensor"))
      return
    }

    val settled = AtomicBoolean(false)
    val handler = Handler(Looper.getMainLooper())
    var listenerRef: SensorEventListener? = null
    val listener = object : SensorEventListener {
      override fun onSensorChanged(event: SensorEvent) {
        val bpm = event.values.firstOrNull()?.toDouble() ?: return
        if (bpm <= 20.0 || bpm >= 250.0) return
        if (!settled.compareAndSet(false, true)) return
        try {
          manager.unregisterListener(this)
        } catch (_: Throwable) {
        }
        promise.resolve(mapOf("ok" to true, "bpm" to Math.round(bpm)))
      }

      override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }
    listenerRef = listener

    val registered = manager.registerListener(listener, hrSensor, SensorManager.SENSOR_DELAY_NORMAL)
    if (!registered) {
      promise.resolve(mapOf("ok" to false, "reason" to "register_failed"))
      return
    }
    handler.postDelayed({
      if (!settled.compareAndSet(false, true)) return@postDelayed
      try {
        listenerRef?.let { manager.unregisterListener(it) }
      } catch (_: Throwable) {
      }
      promise.resolve(mapOf("ok" to false, "reason" to "timeout"))
    }, 6_000L)
  }

  /**
   * Short (1.2s), foreground-only posture & vibration micro-sample.
   *
   * Immediately unregisters the accelerometer after ~1.2s — never runs in the
   * background. Classifies whether the phone is flat on a desk (`desk_still`),
   * held stationary (`handheld_still`), lightly moving (`handheld_active`), or
   * experiencing sustained rhythmic/vehicle vibration (`moving_rhythmic`).
   */
  fun sampleForegroundPosture(context: Context?, promise: Promise) {
    if (context == null) {
      promise.resolve(mapOf("ok" to false, "posture" to "unknown"))
      return
    }
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    if (power != null && !power.isInteractive) {
      // Hard battery guardrail: never sample raw accelerometer while screen is off.
      promise.resolve(mapOf("ok" to false, "posture" to "screen_off"))
      return
    }
    val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    val accel = manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    if (manager == null || accel == null) {
      promise.resolve(mapOf("ok" to false, "posture" to "unavailable"))
      return
    }

    val mags = mutableListOf<Double>()
    val zValues = mutableListOf<Double>()
    val settled = AtomicBoolean(false)
    val handler = Handler(Looper.getMainLooper())

    val listener = object : SensorEventListener {
      override fun onSensorChanged(event: SensorEvent) {
        if (settled.get()) return
        val x = event.values[0].toDouble()
        val y = event.values[1].toDouble()
        val z = event.values[2].toDouble()
        val mag = sqrt(x * x + y * y + z * z)
        mags.add(mag)
        zValues.add(abs(z))
      }

      override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }

    manager.registerListener(listener, accel, SensorManager.SENSOR_DELAY_UI)

    handler.postDelayed({
      if (!settled.compareAndSet(false, true)) return@postDelayed
      try {
        manager.unregisterListener(listener)
      } catch (_: Throwable) {
      }
      if (mags.size < 4) {
        promise.resolve(mapOf("ok" to false, "posture" to "insufficient_samples"))
        return@postDelayed
      }
      val mean = mags.average()
      val variance = mags.map { (it - mean) * (it - mean) }.average()
      val stdDev = sqrt(variance)
      val meanAbsZ = zValues.average()
      val flatOnSurface = meanAbsZ >= 9.2 && stdDev < 0.12
      val posture = when {
        flatOnSurface -> "desk_still"
        stdDev < 0.25 -> "handheld_still"
        stdDev < 1.2 -> "handheld_active"
        else -> "moving_rhythmic"
      }
      promise.resolve(
        mapOf(
          "ok" to true,
          "posture" to posture,
          "stdDev" to Math.round(stdDev * 1000.0) / 1000.0,
          "flatOnSurface" to flatOnSurface,
          "sampleCount" to mags.size,
        ),
      )
    }, 1_200L)
  }
}
