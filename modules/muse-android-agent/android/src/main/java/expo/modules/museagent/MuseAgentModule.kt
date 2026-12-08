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
  }
}
