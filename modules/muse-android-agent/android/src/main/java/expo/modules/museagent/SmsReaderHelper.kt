package expo.modules.museagent

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony

/**
 * Read-only SMS inbox helper for the on-device extraction pipeline.
 *
 * SMS matters because the notification shade truncates long messages, drops
 * history after the user clears it, and often collapses bank / parcel / rail
 * notices into one line. The inbox keeps the full body for days.
 *
 * Hard privacy rule: any message that looks like a one-time / login / payment
 * verification code is dropped here, inside Kotlin. It never reaches JS, the
 * local SLM, the local database, or the cloud.
 */
object SmsReaderHelper {
  private const val MAX_LIMIT = 100

  /**
   * Login / payment codes. Deliberately broad: a false positive only costs one
   * skipped extraction, while a false negative leaks a credential.
   */
  private val OTP_PATTERN = Regex(
    "(验证码|校验码|动态码|动态密码|一次性密码|登录码|授权码|支付密码|取款密码|" +
      "OTP|verification\\s*code|security\\s*code|auth(?:entication)?\\s*code|one[\\s-]*time\\s*(?:password|code))",
    RegexOption.IGNORE_CASE,
  )

  fun hasPermission(context: Context): Boolean =
    context.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED

  /**
   * Returns at most [limit] non-OTP inbox messages newer than [sinceMs] (0 = no
   * lower bound), newest first.
   */
  fun readRecent(context: Context, limit: Int, sinceMs: Long): Map<String, Any?> {
    if (!hasPermission(context)) {
      return mapOf(
        "ok" to false,
        "items" to emptyList<Any>(),
        "message" to "未授予读取短信权限",
      )
    }

    val cappedLimit = limit.coerceIn(1, MAX_LIMIT)
    val items = mutableListOf<Map<String, Any?>>()
    val projection = arrayOf(
      Telephony.Sms._ID,
      Telephony.Sms.ADDRESS,
      Telephony.Sms.BODY,
      Telephony.Sms.DATE,
    )
    val selection = if (sinceMs > 0) "${Telephony.Sms.DATE} >= ?" else null
    val selectionArgs = if (sinceMs > 0) arrayOf(sinceMs.toString()) else null

    try {
      context.contentResolver.query(
        Telephony.Sms.Inbox.CONTENT_URI,
        projection,
        selection,
        selectionArgs,
        "${Telephony.Sms.DATE} DESC",
      )?.use { cursor ->
        val idIndex = cursor.getColumnIndex(Telephony.Sms._ID)
        val addressIndex = cursor.getColumnIndex(Telephony.Sms.ADDRESS)
        val bodyIndex = cursor.getColumnIndex(Telephony.Sms.BODY)
        val dateIndex = cursor.getColumnIndex(Telephony.Sms.DATE)

        while (cursor.moveToNext() && items.size < cappedLimit) {
          val body = if (bodyIndex >= 0) cursor.getString(bodyIndex) else null
          if (body.isNullOrBlank()) continue
          // Hard block: OTP / credential messages never leave this function.
          if (OTP_PATTERN.containsMatchIn(body)) continue

          items.add(
            mapOf(
              "id" to if (idIndex >= 0) cursor.getLong(idIndex).toString() else "",
              "address" to (if (addressIndex >= 0) cursor.getString(addressIndex) else null).orEmpty(),
              "body" to body,
              "date" to if (dateIndex >= 0) cursor.getLong(dateIndex) else 0L,
            ),
          )
        }
      }
    } catch (error: SecurityException) {
      return mapOf(
        "ok" to false,
        "items" to emptyList<Any>(),
        "message" to "读取短信被系统拒绝：${error.message ?: "SecurityException"}",
      )
    } catch (error: Exception) {
      return mapOf(
        "ok" to false,
        "items" to emptyList<Any>(),
        "message" to "读取短信失败：${error.message ?: error.javaClass.simpleName}",
      )
    }

    return mapOf(
      "ok" to true,
      "items" to items,
      "message" to "读取 ${items.size} 条短信（已跳过验证码）",
    )
  }
}
