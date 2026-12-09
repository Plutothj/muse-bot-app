package expo.modules.museagent

import android.Manifest
import android.Manifest.permission.CALL_PHONE
import android.Manifest.permission.SEND_SMS
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import android.util.Log

/**
 * SMS and telephony, behind a hard safety boundary.
 *
 * These are the first tools that can reach another human being, so every entry
 * point assumes the model could be wrong: numbers are normalised and screened
 * before anything is dialled, emergency numbers are refused outright, and a
 * missing runtime permission degrades to a prefilled system UI instead of
 * failing silently.
 *
 * The approval gate itself lives above this layer (the cloud requires an
 * `approvalId`, the dispatcher marks the tools `requiresUserConfirm`), but this
 * file does not trust that: `sendSms`/`placeCall` are only ever called from the
 * dispatcher after an approval, and they still validate the number.
 */
object PhoneCommsHelper {

  private const val TAG = "MusePhoneComms"

  /**
   * Numbers that must never be reached silently.
   *
   * Emergency services and premium-rate short codes. Matching is done on the
   * digits with separators stripped, because "110", "1-1-0" and "+86 110" must
   * all be treated the same way.
   */
  private val EMERGENCY_NUMBERS = setOf(
    "110", "119", "120", "122", // mainland China
    "112", // GSM international emergency
    "911", "999", "000", // US / UK / AU
  )

  /** Premium / service short codes that can bill the user. */
  private val PREMIUM_PREFIXES = listOf("400", "95", "96", "168")

  fun hasSmsPermission(context: Context): Boolean =
    context.checkSelfPermission(SEND_SMS) == PackageManager.PERMISSION_GRANTED

  fun hasCallPermission(context: Context): Boolean =
    context.checkSelfPermission(CALL_PHONE) == PackageManager.PERMISSION_GRANTED

  /**
   * Strips everything except digits and a leading `+`.
   *
   * Kept deliberately conservative: no country-code inference, no rewriting.
   * A number the user did not literally confirm must not be silently
   * "corrected" into a different one.
   */
  fun normaliseNumber(raw: String): String {
    val trimmed = raw.trim()
    val hasPlus = trimmed.startsWith("+")
    val digits = trimmed.filter { it.isDigit() }
    return if (hasPlus) "+$digits" else digits
  }

  /**
   * Why a number is refused, or null when it is safe to proceed.
   *
   * Returning a reason rather than a boolean lets the tool layer tell the user
   * what happened instead of a bare "failed".
   */
  fun rejectionReason(number: String): String? {
    val digits = number.filter { it.isDigit() }
    if (digits.length < 3) return "号码太短，无法识别"
    if (digits.length > 20) return "号码过长，无法识别"

    // Emergency: compare the national significant part, so "+86110" is caught.
    val national = digits.removePrefix("86").removePrefix("0")
    if (EMERGENCY_NUMBERS.any { national == it || digits == it }) {
      return "紧急号码必须由你本人手动拨打，Muse 不会代为呼出"
    }
    if (PREMIUM_PREFIXES.any { digits.startsWith(it) }) {
      return "该号码可能是付费服务号，请手动确认后再拨"
    }
    return null
  }

  /** Default SIM slot for SMS, or null when the platform cannot report it. */
  private fun defaultSmsSubscriptionId(context: Context): Int? {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
        val manager = context.getSystemService(SubscriptionManager::class.java)
        val id = manager?.defaultSmsSubscriptionId ?: SubscriptionManager.INVALID_SUBSCRIPTION_ID
        if (id == SubscriptionManager.INVALID_SUBSCRIPTION_ID) null else id
      } else {
        null
      }
    } catch (error: Throwable) {
      Log.w(TAG, "could not resolve default SMS subscription", error)
      null
    }
  }

  /**
   * Sends a message, or opens the composer when SEND_SMS is not granted.
   *
   * Returns a human-readable outcome. Multi-part splitting is handled by
   * `sendMultipartTextMessage`, which is what makes long Chinese messages work —
   * a plain `sendTextMessage` truncates past 70 characters.
   */
  fun sendSms(
    context: Context,
    rawNumber: String,
    body: String,
    subscriptionId: Int? = null,
  ): Map<String, Any?> {
    val number = normaliseNumber(rawNumber)
    rejectionReason(number)?.let { reason ->
      return mapOf("ok" to false, "delivered" to false, "mode" to "rejected", "message" to reason)
    }
    if (body.isBlank()) {
      return mapOf("ok" to false, "delivered" to false, "mode" to "rejected", "message" to "短信内容为空")
    }

    // No permission: hand over to the system composer with the text prefilled.
    // The user presses send themselves, which is the honest fallback rather than
    // a fake success.
    if (!hasSmsPermission(context)) {
      return openSmsComposer(context, number, body)
    }

    return try {
      val smsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val subId = subscriptionId ?: defaultSmsSubscriptionId(context)
        if (subId != null) {
          context.getSystemService(SmsManager::class.java).createForSubscriptionId(subId)
        } else {
          context.getSystemService(SmsManager::class.java)
        }
      } else {
        @Suppress("DEPRECATION")
        SmsManager.getDefault()
      }

      val parts = smsManager.divideMessage(body)
      val sentIntents = ArrayList<PendingIntent>(parts.size)

      // `SENT` fires per part; the last one is the meaningful completion signal.
      for (index in parts.indices) {
        val intent = Intent(SMS_SENT_ACTION).apply {
          setPackage(context.packageName)
          putExtra(EXTRA_PART_INDEX, index)
          putExtra(EXTRA_PART_COUNT, parts.size)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
          (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        sentIntents.add(
          PendingIntent.getBroadcast(context, index, intent, flags),
        )
      }

      smsManager.sendMultipartTextMessage(number, null, parts, sentIntents, null)

      mapOf(
        "ok" to true,
        // Delivery is asynchronous; the SENT broadcast reports the real result.
        // Saying "sent" here would overstate what is known.
        "delivered" to null,
        "mode" to "silent",
        "parts" to parts.size,
        "message" to "已提交发送（${parts.size} 条分段），送达状态由系统回执确认",
      )
    } catch (error: Throwable) {
      Log.w(TAG, "sendMultipartTextMessage failed", error)
      // A ROM that refuses SEND_SMS at the last moment still gets a usable path.
      openSmsComposer(context, number, body)
    }
  }

  private fun openSmsComposer(context: Context, number: String, body: String): Map<String, Any?> {
    return try {
      val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$number")).apply {
        putExtra("sms_body", body)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      mapOf(
        "ok" to true,
        "delivered" to false,
        "mode" to "composer",
        "message" to "未授予短信权限，已打开短信界面并预填内容，需要你手动点发送",
      )
    } catch (error: Throwable) {
      mapOf(
        "ok" to false,
        "delivered" to false,
        "mode" to "failed",
        "message" to "无法打开短信界面：${error.message ?: "unknown"}",
      )
    }
  }

  /**
   * Places a call, or opens the dialer when CALL_PHONE is not granted.
   *
   * `mode = "direct_call"` asks for a real call; `"dialer_only"` always opens
   * the dialer. Both fall back to the dialer without the permission.
   */
  fun placeCall(
    context: Context,
    rawNumber: String,
    mode: String,
    speakerphone: Boolean = false,
  ): Map<String, Any?> {
    val number = normaliseNumber(rawNumber)
    rejectionReason(number)?.let { reason ->
      // Emergency numbers are refused even in dialer mode: prefilling 110 and
      // leaving the call button one tap away is exactly the accident this guard
      // exists to prevent.
      return mapOf("ok" to false, "mode" to "rejected", "message" to reason)
    }

    val wantsDirect = mode == "direct_call"
    val canDirect = wantsDirect && hasCallPermission(context)

    if (canDirect) {
      return try {
        val intent = Intent(Intent.ACTION_CALL, Uri.parse("tel:$number")).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          if (speakerphone) {
            putExtra("android.telecom.extra.START_CALL_WITH_SPEAKERPHONE", true)
          }
        }
        context.startActivity(intent)
        mapOf("ok" to true, "mode" to "direct_call", "message" to "已发起呼叫")
      } catch (error: SecurityException) {
        // Permission was revoked between the check and the call.
        openDialer(context, number)
      } catch (error: Throwable) {
        Log.w(TAG, "ACTION_CALL failed", error)
        openDialer(context, number)
      }
    }

    return openDialer(context, number)
  }

  private fun openDialer(context: Context, number: String): Map<String, Any?> {
    return try {
      // ACTION_DIAL never needs CALL_PHONE, and it cannot place a call on its
      // own — the user still presses the call button.
      val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number")).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      mapOf(
        "ok" to true,
        "mode" to "dialer",
        "message" to "已打开拨号盘并填好号码，需要你手动点呼叫",
      )
    } catch (error: Throwable) {
      mapOf(
        "ok" to false,
        "mode" to "failed",
        "message" to "无法打开拨号盘：${error.message ?: "unknown"}",
      )
    }
  }

  /** Permission snapshot, so the UI can explain what will happen before a tap. */
  fun permissionState(context: Context): Map<String, Boolean> = mapOf(
    "sms" to hasSmsPermission(context),
    "call" to hasCallPermission(context),
  )

  const val SMS_SENT_ACTION = "expo.modules.museagent.SMS_SENT"
  private const val EXTRA_PART_INDEX = "part_index"
  private const val EXTRA_PART_COUNT = "part_count"
}
