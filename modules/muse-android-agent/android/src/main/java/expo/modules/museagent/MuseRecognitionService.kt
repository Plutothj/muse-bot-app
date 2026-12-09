package expo.modules.museagent

import android.content.Intent
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

/**
 * Recognition service stub for the assistant role.
 *
 * `android:recognitionService` is a *required* attribute of
 * `voice-interaction-service`: the platform attrs declare it so, and on
 * Android 12+ the system silently resets an assistant whose config omits it.
 * That omission is why Muse never appeared in the "digital assistant" chooser,
 * which made the 设为默认助理 button look dead.
 *
 * Muse's real recognition path is the app's own voice screen (expo-audio →
 * `/v1/asr`), not this service. Declaring the component is what the role
 * requires; transcription deliberately does not happen here, so every request
 * is answered with `ERROR_CLIENT` and the assistant session launches the app's
 * voice UI instead.
 *
 * Note: `onStartListening` / `onStopListening` / `onCancel` are abstract on
 * `RecognitionService`, so there is no `super` implementation to call.
 */
class MuseRecognitionService : RecognitionService() {

  override fun onStartListening(recognizerIntent: Intent, listener: Callback) {
    listener.error(SpeechRecognizer.ERROR_CLIENT)
  }

  override fun onStopListening(listener: Callback) {
    // Nothing is in flight; the request already failed in onStartListening.
  }

  override fun onCancel(listener: Callback) {
    // Nothing is in flight.
  }
}
