package expo.modules.museagent

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import expo.modules.kotlin.Promise
import java.io.File
import java.time.Instant

/**
 * Reads the most recent screenshot and turns it into text on-device.
 *
 * The OCR runs locally with ML Kit; only the recognized text leaves the phone.
 * That keeps a screenshot that may contain a bill or a meeting invite from being
 * uploaded as a raw image.
 */
object ScreenshotOcr {

  fun latestScreenshot(context: Context): Pair<Uri, Long>? {
    val collection = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
      MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
    } else {
      MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    }
    val projection = arrayOf(
      MediaStore.Images.Media._ID,
      MediaStore.Images.Media.DISPLAY_NAME,
      MediaStore.Images.Media.DATE_ADDED,
    )

    context.contentResolver.query(
      collection,
      projection,
      null,
      null,
      "${MediaStore.Images.Media.DATE_ADDED} DESC",
    )?.use { cursor ->
      var scanned = 0
      while (cursor.moveToNext() && scanned < 80) {
        scanned += 1
        val name = cursor.getString(
          cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME),
        ) ?: continue
        val looksLikeScreenshot =
          name.contains("screenshot", ignoreCase = true) || name.contains("截屏")
        if (!looksLikeScreenshot) continue
        val id = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID))
        val added = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_ADDED))
        return ContentUris.withAppendedId(collection, id) to added * 1000L
      }
    }
    return null
  }

  fun recognize(context: Context, uri: Uri, takenAt: Long, promise: Promise) {
    try {
      val image = InputImage.fromFilePath(context, uri)
      runRecognition(image, takenAt, promise)
    } catch (error: Throwable) {
      promise.resolve(mapOf("ok" to false, "message" to (error.message ?: "截图读取失败")))
    }
  }

  /**
   * OCRs an arbitrary image URI, not just the newest screenshot.
   *
   * Share intents deliver either a `content://` URI with a temporary read grant
   * or a plain cache path. Both are accepted here; no media-library permission
   * is needed because the grant travels with the intent.
   */
  fun recognizeUri(context: Context, uriString: String, promise: Promise) {
    try {
      val raw = uriString.trim()
      if (raw.isEmpty()) {
        promise.resolve(mapOf("ok" to false, "message" to "图片地址为空"))
        return
      }
      val parsed = Uri.parse(raw)
      val image = if (parsed.scheme.isNullOrBlank()) {
        InputImage.fromFilePath(context, Uri.fromFile(File(raw)))
      } else {
        InputImage.fromFilePath(context, parsed)
      }
      runRecognition(image, null, promise)
    } catch (error: Throwable) {
      promise.resolve(mapOf("ok" to false, "message" to (error.message ?: "图片读取失败")))
    }
  }

  private fun runRecognition(image: InputImage, takenAt: Long?, promise: Promise) {
    val recognizer = TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
    recognizer.process(image)
      .addOnSuccessListener { result ->
        recognizer.close()
        val payload = mutableMapOf<String, Any?>(
          "ok" to true,
          "text" to result.text,
          "blocks" to result.textBlocks.size,
        )
        if (takenAt != null) payload["takenAt"] = Instant.ofEpochMilli(takenAt).toString()
        promise.resolve(payload)
      }
      .addOnFailureListener { error ->
        recognizer.close()
        promise.resolve(
          mapOf("ok" to false, "message" to (error.message ?: "图片识别失败")),
        )
      }
  }
}
