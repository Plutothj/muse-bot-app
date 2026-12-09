package expo.modules.museagent

import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.util.Log

/**
 * Recognition service declared for the assistant role.
 *
 * Two conflicting requirements meet here:
 *
 *  - `android:recognitionService` is a **required** attribute of
 *    `voice-interaction-service`; Android 12+ resets an assistant whose config
 *    omits it. Omitting it, or pointing it at nothing, means Muse never appears
 *    in the system assistant chooser.
 *  - `expo-speech-recognition` resolves *a* `RecognitionService` to drive, and
 *    on this device it picks the app's own declared service before the system
 *    one.
 *
 * The first version answered every request with `ERROR_CLIENT` on the theory
 * that the service only needed to exist. That combination made the mic button
 * flash and revert: the recognizer bound to Muse, got an immediate error, and
 * emitted `end` before any audio was captured.
 *
 * So this service now behaves like a real recognizer: it resolves the platform's
 * own recognition service (anything but itself) and forwards every callback to
 * it verbatim. When no other service is installed it reports the failure
 * honestly instead of silently no-op'ing.
 */
class MuseRecognitionService : RecognitionService() {

  private var delegate: SpeechRecognizer? = null

  override fun onCreate() {
    super.onCreate()
    delegate = createDelegate()?.let { component ->
      try {
        SpeechRecognizer.createSpeechRecognizer(applicationContext, component)
      } catch (error: Throwable) {
        Log.w(TAG, "could not bind delegate $component", error)
        null
      }
    }
  }

  override fun onStartListening(recognizerIntent: Intent, listener: Callback) {
    val recognising = delegate
    if (recognising == null) {
      listener.error(SpeechRecognizer.ERROR_CLIENT)
      return
    }

    recognising.setRecognitionListener(object : android.speech.RecognitionListener {
      override fun onReadyForSpeech(params: Bundle?) = listener.readyForSpeech(params)
      override fun onBeginningOfSpeech() = listener.beginningOfSpeech()
      override fun onRmsChanged(rmsdB: Float) = listener.rmsChanged(rmsdB)
      override fun onBufferReceived(buffer: ByteArray?) = listener.bufferReceived(buffer)
      override fun onEndOfSpeech() = listener.endOfSpeech()
      override fun onPartialResults(partialResults: Bundle?) =
        listener.partialResults(partialResults)

      // `onEvent` is abstract on RecognitionListener but has no counterpart on
      // RecognitionService.Callback (android-35 exposes no event() method), so
      // there is nothing to forward it to.
      override fun onEvent(eventType: Int, params: Bundle?) {
        // Intentionally not forwarded.
      }

      override fun onError(error: Int) = listener.error(error)

      override fun onResults(results: Bundle?) {
        // `RecognitionService.Callback.results` requires the SpeechRecognizer
        // contract: RESULTS_RECOGNITION is the key the platform reads.
        listener.results(results)
      }
    })

    try {
      recognising.startListening(recognizerIntent)
    } catch (error: Throwable) {
      Log.w(TAG, "delegate startListening failed", error)
      listener.error(SpeechRecognizer.ERROR_CLIENT)
    }
  }

  override fun onStopListening(listener: Callback) {
    runCatching { delegate?.stopListening() }
  }

  override fun onCancel(listener: Callback) {
    runCatching { delegate?.cancel() }
  }

  override fun onDestroy() {
    runCatching { delegate?.destroy() }
    delegate = null
    super.onDestroy()
  }

  /**
   * The platform recognizer to delegate to, skipping this service.
   *
   * Resolution order: the explicit `androidRecognitionServicePackage` the user's
   * RecognizerIntent names (unused here), then whatever else the system has —
   * in practice Google's. Returning null means "no recognizer on this device".
   */
  private fun createDelegate(): ComponentName? {
    val self = ComponentName(this, MuseRecognitionService::class.java)
    return try {
      packageManager
        .queryIntentServices(Intent(RecognitionService.SERVICE_INTERFACE), 0)
        .asSequence()
        .mapNotNull { info ->
          val name = info.serviceInfo?.name ?: return@mapNotNull null
          val pkg = info.serviceInfo.packageName ?: return@mapNotNull null
          ComponentName(pkg, name)
        }
        .firstOrNull { it != self }
    } catch (error: Throwable) {
      Log.w(TAG, "queryIntentServices failed", error)
      null
    }
  }

  companion object {
    private const val TAG = "MuseRecognition"
  }
}
