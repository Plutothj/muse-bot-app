package expo.modules.museagent

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.runBlocking
import java.time.Duration
import java.time.Instant

/**
 * Health Connect bridge.
 *
 * Android's health store is Health Connect: a separate APK on Android 13 and
 * below, part of the platform from 14. Sleep and resting heart rate live there,
 * and the morning brief is built from them.
 *
 * Three states matter to the caller, and they are deliberately distinct:
 *  - provider missing → `isAvailable` false; the UI offers the install page;
 *  - provider present but the read scope was never granted → `hasPermissions`
 *    false; the UI offers the permission screen;
 *  - granted but no sleep session in range → `readSleepHours` null.
 *
 * A null is never turned into 0: "did not sleep" and "did not report" are
 * different facts, and the second must not drive a nudge.
 */
object HealthConnectBridge {

  private const val PROVIDER_PACKAGE = "com.google.android.apps.healthdata"

  /** True when a Health Connect provider can be reached on this device. */
  fun isAvailable(context: Context?): Boolean {
    if (context == null) return false
    return try {
      HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE
    } catch (_: Throwable) {
      false
    }
  }

  /** Whether Muse holds both read scopes the brief depends on. */
  fun hasPermissions(context: Context?): Boolean {
    if (context == null || !isAvailable(context)) return false
    return try {
      val client = HealthConnectClient.getOrCreate(context)
      val granted = runBlocking { client.permissionController.getGrantedPermissions() }
      granted.contains(HealthPermission.getReadPermission(SleepSessionRecord::class))
    } catch (_: Throwable) {
      false
    }
  }

  /**
   * Total sleep time in the 24 hours ending now, in hours, or null when there is
   * nothing to report.
   *
   * Sessions are summed rather than measuring first-to-last start because a
   * broken night (wake in the middle) is two records, and the brief should show
   * the real slept total.
   */
  fun readSleepHours(context: Context?): Double? {
    if (context == null || !hasPermissions(context)) return null
    return try {
      val client = HealthConnectClient.getOrCreate(context)
      val end = Instant.now()
      val start = end.minus(Duration.ofHours(24))
      val request = AggregateRequest(
        metrics = setOf(SleepSessionRecord.SLEEP_DURATION_TOTAL),
        timeRangeFilter = TimeRangeFilter.between(start, end),
      )
      val response = runBlocking { client.aggregate(request) }
      val duration = response[SleepSessionRecord.SLEEP_DURATION_TOTAL] ?: return null
      val hours = duration.toMinutes() / 60.0
      // Anything under 20 minutes is almost certainly a misfiled nap; reporting
      // it as "last night's sleep" would make the brief absurd.
      if (hours < 0.35) null else Math.round(hours * 10) / 10.0
    } catch (_: Throwable) {
      null
    }
  }

  /** Resting heart rate over the last 24h in bpm, or null. */
  fun readRestingHeartRate(context: Context?): Long? {
    if (context == null || !hasPermissions(context)) return null
    return try {
      val client = HealthConnectClient.getOrCreate(context)
      val end = Instant.now()
      val request = AggregateRequest(
        metrics = setOf(
          androidx.health.connect.client.records.RestingHeartRateRecord.BPM_AVG,
        ),
        timeRangeFilter = TimeRangeFilter.between(end.minus(Duration.ofHours(24)), end),
      )
      val response = runBlocking { client.aggregate(request) }
      response[androidx.health.connect.client.records.RestingHeartRateRecord.BPM_AVG]
    } catch (_: Throwable) {
      null
    }
  }

  /** Read scopes Muse needs, for the permission-request intent. */
  fun requiredPermissions(): Set<String> = setOf(
    HealthPermission.getReadPermission(SleepSessionRecord::class),
    HealthPermission.getReadPermission(
      androidx.health.connect.client.records.RestingHeartRateRecord::class,
    ),
  )

  /**
   * Opens the Health Connect app's own settings, where read scopes are granted.
   *
   * Falls back to the store page when the provider is not installed.
   */
  fun openPermissionSettings(context: Context?): Boolean {
    if (context == null) return false
    if (!isAvailable(context)) return openInstallPage(context)
    return try {
      context.startActivity(
        android.content.Intent(
          "androidx.health.ACTION_HEALTH_CONNECT_SETTINGS",
        ).apply { addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK) },
      )
      true
    } catch (_: Throwable) {
      // Pre-Android-14 builds expose the provider app instead.
      openInstallPage(context)
    }
  }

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
