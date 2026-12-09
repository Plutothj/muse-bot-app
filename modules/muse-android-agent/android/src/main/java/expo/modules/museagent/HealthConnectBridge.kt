package expo.modules.museagent

import android.content.Context

/**
 * Health Connect bridge.
 *
 * Android's health store is Health Connect (a separate APK on Android 13 and
 * below, part of the platform from 14). Reading sleep/HRV needs the
 * androidx.health.connect client library, which is NOT a dependency of this
 * module yet — adding it would make every build require it, and a build that
 * cannot resolve it fails entirely rather than degrading.
 *
 * So this bridge reports only what it can actually know:
 *  - whether the Health Connect provider is installed;
 *  - whether the app appears to hold read permissions;
 *  - how to open the install page.
 *
 * `readSleepHours` deliberately returns null instead of a reflective guess: the
 * aggregate response type changes across library versions, and a wrong number
 * here would feed the morning brief with fabricated sleep data. When the
 * dependency is added, this is the single function to fill in.
 */
object HealthConnectBridge {

  private const val PROVIDER_PACKAGE = "com.google.android.apps.healthdata"

  /** True when the platform can reach a Health Connect provider. */
  fun isAvailable(context: Context?): Boolean {
    if (context == null) return false
    return try {
      context.packageManager.getPackageInfo(PROVIDER_PACKAGE, 0)
      true
    } catch (_: Exception) {
      // Android 14+ integrates Health Connect into the platform.
      android.os.Build.VERSION.SDK_INT >= 34
    }
  }

  /**
   * Whether Muse holds the read scopes it needs.
   *
   * Returns false when the permission-check UI has never run, which is the
   * truthful answer before the user connects anything.
   */
  fun hasPermissions(context: Context?): Boolean {
    if (context == null || !isAvailable(context)) return false
    val required = setOf(
      "android.permission.health.READ_SLEEP",
      "android.permission.health.READ_HEART_RATE",
    )
    return required.all { permission ->
      try {
        context.checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED
      } catch (_: Exception) {
        false
      }
    }
  }

  /**
   * Last night's sleep in hours.
   *
   * Not implemented: see the class comment. Returning null keeps the caller (and
   * the agent) honest — "unknown" is a different fact from "0 hours".
   */
  fun readSleepHours(@Suppress("UNUSED_PARAMETER") context: Context?): Double? = null

  /** Opens Health Connect's store page (or the app) so the user can connect. */
  fun openInstallPage(context: Context?): Boolean {
    if (context == null) return false
    return try {
      val launch = context.packageManager.getLaunchIntentForPackage(PROVIDER_PACKAGE)
      if (launch != null) {
        launch.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(launch)
      } else {
        context.startActivity(
          android.content.Intent(
            android.content.Intent.ACTION_VIEW,
            android.net.Uri.parse("market://details?id=$PROVIDER_PACKAGE"),
          ).apply { addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK) },
        )
      }
      true
    } catch (_: Throwable) {
      false
    }
  }
}
