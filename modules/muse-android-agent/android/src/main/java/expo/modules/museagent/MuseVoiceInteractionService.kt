package expo.modules.museagent

import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService

/**
 * System assistant entry point (long-press home / power button).
 *
 * Registers Muse as a candidate `VoiceInteractionService`, which is what makes
 * it appear under Settings → Apps → Default apps → Digital assistant. The
 * session itself does no speech work: it launches the app's own voice screen,
 * which already owns the recording → ASR → chat → TTS loop. Reimplementing that
 * loop here would duplicate the whole pipeline for no gain.
 */
class MuseVoiceInteractionService : VoiceInteractionService() {

  override fun onReady() {
    super.onReady()
    // Nothing to warm up: the session launches the app.
  }

  companion object {
    /**
     * Pre-Android-10 check: is this the enabled voice interaction service?
     * Modern builds use RoleManager instead, but the setting still exists on Q+
     * for devices where the role was granted before the migration.
     */
    fun isAssistant(context: android.content.Context): Boolean {
      val resolved = android.provider.Settings.Secure.getString(
        context.contentResolver,
        "voice_interaction_service",
      ) ?: return false
      return resolved.contains(MuseVoiceInteractionService::class.java.name)
    }
  }
}

/**
 * Session factory for the assistant role.
 *
 * Android requires a `VoiceInteractionSessionService` to be declared alongside
 * the interaction service; without it the assistant role cannot be granted.
 */
class MuseVoiceSessionService : VoiceInteractionSessionService() {
  // `VoiceInteractionSession` only offers (Context) and (Context, Handler);
  // the Bundle the system passes here is not a constructor argument.
  override fun onNewSession(args: Bundle?): VoiceInteractionSession = MuseVoiceSession(this)
}

/**
 * Minimal session: hand off to the app immediately, then finish.
 *
 * `onCreate` is where the system expects the assistant UI to appear, so the
 * launch happens there rather than in `onShow`, which can be delayed while the
 * screen is locked.
 */
class MuseVoiceSession(
  context: android.content.Context,
) : VoiceInteractionSession(context) {

  override fun onCreate() {
    super.onCreate()
    launchVoiceScreen()
  }

  override fun onShow(args: Bundle?, showFlags: Int) {
    super.onShow(args, showFlags)
    launchVoiceScreen()
  }

  private fun launchVoiceScreen() {
    val intent = android.content.Intent(
      android.content.Intent.ACTION_VIEW,
      android.net.Uri.parse("museapp://voice"),
    ).apply {
      addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try {
      context.startActivity(intent)
    } catch (_: Exception) {
      // Assistant UI must not crash the system dialog if the app cannot launch.
    }
    hide()
  }
}
