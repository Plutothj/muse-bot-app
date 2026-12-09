package expo.modules.museagent

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.ActivityCompat

private const val ASSISTANT_ROLE_REQUEST = 4713

class MuseAgentModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MuseAndroidAgent")

    Events("onNativeLocationUpdate", "onNativeMotionUpdate")

    AsyncFunction("hasNotificationAccess") {
      MuseNotificationListener.isEnabled(appContext.reactContext)
    }

    AsyncFunction("listReplyableNotifications") {
      MuseNotificationListener.listReplyable()
    }

    /** Recent notifications for local L0 extraction; never uploaded as-is. */
    AsyncFunction("listRecentNotifications") {
      MuseNotificationListener.listRecent()
    }

    AsyncFunction("replyToNotification") { key: String, text: String ->
      MuseNotificationListener.reply(key, text)
    }

    AsyncFunction("hasUsageAccess") {
      UsageStatsHelper.hasAccess(appContext.reactContext)
    }

    AsyncFunction("getUsageSummary") { range: String ->
      UsageStatsHelper.summary(appContext.reactContext, range)
    }

    AsyncFunction("hasAccessibilityEnabled") {
      MuseAccessibilityService.isEnabled(appContext.reactContext)
    }

    AsyncFunction("readUiTree") {
      MuseAccessibilityService.readCompressedTree(appContext.reactContext)
    }

    AsyncFunction("readCallLog") { limit: Int, onlyMissed: Boolean ->
      LocalDataTools.readCallLog(appContext.reactContext, limit, onlyMissed)
    }

    AsyncFunction("listInstalledApps") { query: String? ->
      LocalDataTools.listInstalledApps(appContext.reactContext, query)
    }

    /**
     * OCRs the newest screenshot on-device. Returns PERMISSION_REQUIRED when the
     * photo read grant is missing; the JS layer shows a permission card.
     */
    AsyncFunction("readRecentScreenshotText") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.resolve(mapOf("ok" to false, "message" to "原生上下文不可用"))
        return@AsyncFunction
      }
      val hasFull = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
      } else {
        context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
      }
      val hasLimited = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED
      if (!hasFull && !hasLimited) {
        promise.resolve(mapOf("ok" to false, "code" to "PERMISSION_REQUIRED"))
        return@AsyncFunction
      }
      val latest = ScreenshotOcr.latestScreenshot(context)
      if (latest == null) {
        promise.resolve(mapOf("ok" to false, "code" to "NO_SCREENSHOT"))
        return@AsyncFunction
      }
      ScreenshotOcr.recognize(context, latest.first, latest.second, promise)
    }

    /**
     * OCRs an image handed over by the system share sheet. The share grant is
     * enough to read the URI, so this works without photo-library permission.
     */
    AsyncFunction("recognizeTextFromUri") { uri: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.resolve(mapOf("ok" to false, "message" to "原生上下文不可用"))
        return@AsyncFunction
      }
      ScreenshotOcr.recognizeUri(context, uri, promise)
    }

    AsyncFunction("runPhoneUseActions") { actions: List<Map<String, Any?>> ->
      MuseAccessibilityService.runActions(appContext.reactContext, actions)
    }

    AsyncFunction("stopPhoneUse") {
      MuseAccessibilityService.stopSession()
    }

    /**
     * Keeps the process alive so the device WebSocket survives backgrounding.
     * Without it Android reclaims the process and pushed approvals only arrive
     * on the next foreground.
     */
    AsyncFunction("startForegroundService") { title: String?, text: String? ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      MuseForegroundService.start(context, title, text)
      true
    }

    AsyncFunction("stopForegroundService") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      MuseForegroundService.stop(context)
      true
    }

    AsyncFunction("isForegroundServiceRunning") {
      // The service is only ever started/stopped through this module, so a
      // static flag set by the service is the cheapest accurate answer.
      MuseForegroundService.isRunning
    }

    // --- wake word --------------------------------------------------------
    AsyncFunction("hasWakeWordModel") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      MuseWakeWordService.hasModel(context)
    }

    AsyncFunction("startWakeWord") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      MuseWakeWordService.start(context)
      true
    }

    AsyncFunction("stopWakeWord") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      MuseWakeWordService.stop(context)
      true
    }

    AsyncFunction("getWakeWordState") {
      mapOf(
        "running" to MuseWakeWordService.isRunning,
        "lastKeyword" to MuseWakeWordService.lastKeyword,
        "lastDetectedAt" to MuseWakeWordService.lastDetectedAt,
        "error" to MuseWakeWordService.lastError,
        "hasModel" to (appContext.reactContext?.let { MuseWakeWordService.hasModel(it) } ?: false),
      )
    }

    // --- Health Connect ---------------------------------------------------
    AsyncFunction("isHealthConnectAvailable") {
      HealthConnectBridge.isAvailable(appContext.reactContext)
    }

    AsyncFunction("hasHealthConnectPermissions") {
      HealthConnectBridge.hasPermissions(appContext.reactContext)
    }

    AsyncFunction("getHealthConnectStatus") {
      HealthConnectBridge.getPermissionStatus(appContext.reactContext)
    }

    AsyncFunction("hasPhotoAccess") {
      val context = appContext.reactContext
        ?: return@AsyncFunction mapOf("granted" to false, "limited" to false)
      val full = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
      } else {
        context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
      }
      val limited = !full &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED
      mapOf("granted" to full, "limited" to limited)
    }

    AsyncFunction("shouldShowPermissionRationale") { permission: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      try {
        ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)
      } catch (_: Throwable) {
        false
      }
    }

    AsyncFunction("restartCallStateObserver") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      CallStateObserver.stop(context)
      CallStateObserver.start(context)
      true
    }

    // --- GMS-free native Android location ---------------------------------
    AsyncFunction("getLocationProvidersState") {
      AndroidLocationProvider.getProvidersState(appContext.reactContext)
    }

    AsyncFunction("getNativeLastKnownLocation") { maxAgeMs: Double? ->
      AndroidLocationProvider.getLastKnownLocation(
        appContext.reactContext,
        maxAgeMs?.toLong() ?: (30 * 60 * 1000L),
      )
    }

    AsyncFunction("getNativeFreshLocation") { timeoutMs: Int?, promise: Promise ->
      AndroidLocationProvider.getFreshLocation(
        appContext.reactContext,
        (timeoutMs ?: 10_000).toLong(),
        promise,
      )
    }

    AsyncFunction("reverseGeocodeNative") { lat: Double, lng: Double ->
      AndroidLocationProvider.reverseGeocodeNative(appContext.reactContext, lat, lng)
    }

    AsyncFunction("startNativeLocationWatch") { minDistanceMeters: Double?, minTimeMs: Double? ->
      AndroidLocationProvider.startWatch(
        appContext.reactContext,
        (minDistanceMeters ?: 80.0).toFloat(),
        (minTimeMs ?: 60_000.0).toLong(),
      ) { update ->
        try {
          sendEvent("onNativeLocationUpdate", update)
        } catch (_: Throwable) {
          // React bridge may be detaching while a location callback fires.
        }
      }
    }

    AsyncFunction("stopNativeLocationWatch") {
      AndroidLocationProvider.stopWatch()
      true
    }

    // --- Hardware Sensor Hub motion & posture sensing ---------------------
    AsyncFunction("startNativeMotionMonitor") {
      NativeMotionSensor.startMotionMonitor(appContext.reactContext) { update ->
        try {
          sendEvent("onNativeMotionUpdate", update)
        } catch (_: Throwable) {
        }
      }
    }

    AsyncFunction("stopNativeMotionMonitor") {
      NativeMotionSensor.stopMotionMonitor()
      true
    }

    AsyncFunction("getNativeMotionSnapshot") {
      NativeMotionSensor.getMotionSnapshot(appContext.reactContext)
    }

    AsyncFunction("sampleForegroundPosture") { promise: Promise ->
      NativeMotionSensor.sampleForegroundPosture(appContext.reactContext, promise)
    }

    // --- Device compute health & streaming SHA-256 (On-Device AI) ---------
    AsyncFunction("getDeviceComputeHealth") {
      DeviceComputeHealth.getComputeHealth(appContext.reactContext)
    }

    AsyncFunction("sha256File") { rawPath: String ->
      DeviceComputeHealth.sha256File(rawPath)
    }

    AsyncFunction("openHealthConnect") {
      HealthConnectBridge.openInstallPage(appContext.reactContext)
    }

    /**
     * Sleep hours for the morning brief. Null means "unknown", never zero:
     * the reading is not implemented until the Health Connect client library is
     * a dependency (see HealthConnectBridge).
     */
    /**
     * Opens Health Connect's permission screen.
     *
     * Health Connect does not use the runtime-permission model, and its
     * permission contract must be launched through a lifecycle-aware launcher —
     * which cannot be registered from this module at call time. Opening the
     * provider's own settings activity is the path that works from a module:
     * the user grants the scopes there, and `hasHealthConnectPermissions` then
     * reports the real state instead of us assuming it.
     */
    AsyncFunction("requestHealthPermissions") {
      HealthConnectBridge.openPermissionSettings(appContext.reactContext)
    }

    AsyncFunction("readSleepHours") {
      HealthConnectBridge.readSleepHours(appContext.reactContext)
    }

    AsyncFunction("readRestingHeartRate") {
      HealthConnectBridge.readRestingHeartRate(appContext.reactContext)
    }

    AsyncFunction("readStepsToday") {
      HealthConnectBridge.readStepsToday(appContext.reactContext)
    }

    AsyncFunction("readHrv") {
      HealthConnectBridge.readHrv(appContext.reactContext)
    }

    /** Read scopes for the permission-request intent on the JS side. */
    AsyncFunction("healthConnectPermissions") {
      HealthConnectBridge.requiredPermissions().toList()
    }

    /** Whether Muse currently holds the system's assistant role. */
    AsyncFunction("isAssistantRoleHeld") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        return@AsyncFunction MuseVoiceInteractionService.isAssistant(context)
      }
      val manager = context.getSystemService(android.app.role.RoleManager::class.java)
      manager?.isRoleHeld(android.app.role.RoleManager.ROLE_ASSISTANT) ?: false
    }

    /** Android 10+ can request the role directly instead of opening settings. */
    AsyncFunction("requestAssistantRole") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@AsyncFunction false
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      val manager = context.getSystemService(android.app.role.RoleManager::class.java)
        ?: return@AsyncFunction false
      if (manager.isRoleHeld(android.app.role.RoleManager.ROLE_ASSISTANT)) {
        return@AsyncFunction true
      }
      activity.runOnUiThread {
        val intent = manager.createRequestRoleIntent(android.app.role.RoleManager.ROLE_ASSISTANT)
        activity.startActivityForResult(intent, ASSISTANT_ROLE_REQUEST)
      }
      true
    }

    /**
     * Call state, for the silence gate (never speak during a call) and the
     * post-call suggestion. Reading state is always safe; the peer name needs
     * the call-log permission and comes back null without it.
     */
    AsyncFunction("getCallState") {
      mapOf(
        "inCall" to CallStateObserver.isInCall,
        "ringing" to CallStateObserver.isRinging,
        "lastCallEndedAt" to CallStateObserver.lastCallEndedAt,
      )
    }

    AsyncFunction("getLastCallPeer") {
      val context = appContext.reactContext
      val peer = CallStateObserver.lastCallPeerName(context)
      mapOf(
        "peer" to peer,
        "known" to CallStateObserver.isKnownContact(context, peer),
      )
    }

    // --- SMS / telephony ---------------------------------------------------
    // These reach another person, so the cloud requires an approvalId and the
    // dispatcher marks them `requiresUserConfirm`. PhoneCommsHelper still
    // validates every number on its own — this layer never assumes the caller
    // was well-behaved.
    AsyncFunction("sendSms") { phoneNumber: String, body: String, subscriptionId: Int? ->
      val context = appContext.reactContext
        ?: return@AsyncFunction mapOf("ok" to false, "message" to "原生上下文不可用")
      PhoneCommsHelper.sendSms(context, phoneNumber, body, subscriptionId)
    }

    AsyncFunction("placeCall") { phoneNumber: String, mode: String, speakerphone: Boolean? ->
      val context = appContext.reactContext
        ?: return@AsyncFunction mapOf("ok" to false, "message" to "原生上下文不可用")
      PhoneCommsHelper.placeCall(context, phoneNumber, mode, speakerphone ?: false)
    }

    AsyncFunction("getTelephonyPermissionState") {
      val context = appContext.reactContext
        ?: return@AsyncFunction mapOf("sms" to false, "call" to false)
      PhoneCommsHelper.permissionState(context)
    }

    /**
     * Whether Muse is exempt from battery optimisation.
     *
     * The settings screen had no way to read this, so even after the user
     * granted the exemption the row showed nothing and looked like the button
     * had failed.
     */
    AsyncFunction("isIgnoringBatteryOptimizations") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      val power = context.getSystemService(android.content.Context.POWER_SERVICE)
        as? android.os.PowerManager ?: return@AsyncFunction false
      power.isIgnoringBatteryOptimizations(context.packageName)
    }

    OnCreate {
      CallStateObserver.start(appContext.reactContext)
    }

    OnDestroy {
      AndroidLocationProvider.stopWatch()
      NativeMotionSensor.stopMotionMonitor()
      CallStateObserver.stop(appContext.reactContext)
    }
  }
}
