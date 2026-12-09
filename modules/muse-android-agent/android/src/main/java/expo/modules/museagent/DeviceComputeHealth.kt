package expo.modules.museagent

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.StatFs
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

/**
 * Native device compute health & streaming SHA-256 helper for On-Device AI.
 *
 * Supplies the exact physical signals required by `android_on_device_ai_spec.md`:
 *  - Total RAM / Available RAM (MB) + lowMemory flag (`ActivityManager.MemoryInfo`)
 *  - Battery level, charging state, and real battery temperature in °C
 *  - Free internal storage (MB) before downloading 400MB–1.1GB GGUF models
 *  - Streaming SHA-256 checksum on native disk without pulling model bytes into JS RAM
 */
object DeviceComputeHealth {

  fun getComputeHealth(context: Context?): Map<String, Any?> {
    if (context == null) {
      return mapOf(
        "totalRamMb" to 0,
        "availableRamMb" to 0,
        "lowMemory" to true,
        "batteryLevel" to -1,
        "isCharging" to false,
        "batteryTempC" to null,
        "freeStorageMb" to 0,
      )
    }

    var totalRamMb = 0L
    var availableRamMb = 0L
    var lowMemory = false
    try {
      val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      if (am != null) {
        val info = ActivityManager.MemoryInfo()
        am.getMemoryInfo(info)
        totalRamMb = info.totalMem / (1024L * 1024L)
        availableRamMb = info.availMem / (1024L * 1024L)
        lowMemory = info.lowMemory
      }
    } catch (_: Throwable) {
    }

    var batteryLevel = -1
    var isCharging = false
    var batteryTempC: Double? = null
    try {
      val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
      if (intent != null) {
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
        if (level >= 0 && scale > 0) {
          batteryLevel = (level * 100) / scale
        }
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
          status == BatteryManager.BATTERY_STATUS_FULL
        val tempTenths = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
        if (tempTenths != Int.MIN_VALUE && tempTenths > 0) {
          batteryTempC = tempTenths / 10.0
        }
      }
    } catch (_: Throwable) {
    }

    var freeStorageMb = 0L
    try {
      val stat = StatFs(context.filesDir.absolutePath)
      freeStorageMb = stat.availableBytes / (1024L * 1024L)
    } catch (_: Throwable) {
    }

    return mapOf(
      "totalRamMb" to totalRamMb,
      "availableRamMb" to availableRamMb,
      "lowMemory" to lowMemory,
      "batteryLevel" to batteryLevel,
      "isCharging" to isCharging,
      "batteryTempC" to batteryTempC,
      "freeStorageMb" to freeStorageMb,
    )
  }

  /**
   * Computes SHA-256 of a local file using a 256 KB streaming buffer so a 1 GB
   * GGUF model never spikes app memory.
   */
  fun sha256File(rawPath: String): Map<String, Any?> {
    val cleanPath = rawPath.removePrefix("file://")
    val file = File(cleanPath)
    if (!file.exists() || !file.isFile) {
      return mapOf("ok" to false, "error" to "文件不存在")
    }
    return try {
      val digest = MessageDigest.getInstance("SHA-256")
      val buffer = ByteArray(256 * 1024)
      FileInputStream(file).use { stream ->
        while (true) {
          val read = stream.read(buffer)
          if (read <= 0) break
          digest.update(buffer, 0, read)
        }
      }
      val hex = digest.digest().joinToString("") { "%02x".format(it) }
      mapOf("ok" to true, "sha256" to hex, "sizeBytes" to file.length())
    } catch (error: Throwable) {
      mapOf("ok" to false, "error" to (error.message ?: "计算校验失败"))
    }
  }
}
