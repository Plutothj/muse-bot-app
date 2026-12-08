package expo.modules.museagent

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MuseAgentModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MuseAndroidAgent")

    AsyncFunction("hasNotificationAccess") {
      MuseNotificationListener.isEnabled(appContext.reactContext)
    }

    AsyncFunction("listReplyableNotifications") {
      MuseNotificationListener.listReplyable()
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
  }
}
