package expo.modules.museagent

import android.content.Context
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager

/**
 * Call-state observer.
 *
 * Two things need this: the silence gate (never talk over a phone call) and the
 * post-call suggestion ("you just hung up with 王老师 — send the notes?").
 *
 * The package that made the call is not exposed to apps, so the suggestion is
 * derived from the last matched contact in the call log rather than from the
 * telephony API. That requires READ_CALL_LOG, which the user grants in settings;
 * without it the observer still reports ringing/offhook so the silence gate
 * works, and the post-call hint is simply skipped.
 */
object CallStateObserver {

  private var listener: Any? = null

  @Volatile
  var isInCall: Boolean = false
    private set

  @Volatile
  var isRinging: Boolean = false
    private set

  /** Last call that ended, for the "会后代回" suggestion. */
  @Volatile
  var lastCallEndedAt: Long = 0L
    private set

  fun start(context: Context?, onStateChanged: (() -> Unit)? = null) {
    if (context == null) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val manager = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return
      val callback = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
        override fun onCallStateChanged(state: Int) {
          apply(state)
          onStateChanged?.invoke()
        }
      }
      listener = callback
      try {
        manager.registerTelephonyCallback(context.mainExecutor, callback)
      } catch (_: SecurityException) {
        // No telephony permission: silence gate degrades to "unknown".
      }
    } else {
      @Suppress("DEPRECATION")
      val manager = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return
      @Suppress("DEPRECATION")
      val phoneListener = object : PhoneStateListener() {
        @Deprecated("Deprecated in Java")
        override fun onCallStateChanged(state: Int, phoneNumber: String?) {
          apply(state)
          onStateChanged?.invoke()
        }
      }
      listener = phoneListener
      @Suppress("DEPRECATION")
      manager.listen(phoneListener, PhoneStateListener.LISTEN_CALL_STATE)
    }
  }

  fun stop(context: Context?) {
    if (context == null) return
    val manager = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return
    when (val current = listener) {
      is TelephonyCallback -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        try {
          manager.unregisterTelephonyCallback(current)
        } catch (_: Exception) {
        }
      }
      is PhoneStateListener -> {
        @Suppress("DEPRECATION")
        manager.listen(current, PhoneStateListener.LISTEN_NONE)
      }
    }
    listener = null
  }

  private fun apply(state: Int) {
    when (state) {
      TelephonyManager.CALL_STATE_RINGING -> {
        isRinging = true
        isInCall = false
      }
      TelephonyManager.CALL_STATE_OFFHOOK -> {
        isRinging = false
        isInCall = true
      }
      else -> {
        if (isInCall) lastCallEndedAt = System.currentTimeMillis()
        isRinging = false
        isInCall = false
      }
    }
  }

  /**
   * Name of the most recent call peer, read from the call log.
   *
   * Returns null when the permission is missing or the log is empty; the caller
   * must treat that as "no suggestion" rather than inventing one.
   */
  fun lastCallPeerName(context: Context?): String? {
    if (context == null) return null
    val projection = arrayOf(
      android.provider.CallLog.Calls.CACHED_NAME,
      android.provider.CallLog.Calls.NUMBER,
    )
    return try {
      context.contentResolver.query(
        android.provider.CallLog.Calls.CONTENT_URI,
        projection,
        null,
        null,
        "${android.provider.CallLog.Calls.DATE} DESC",
      )?.use { cursor ->
        if (!cursor.moveToFirst()) return null
        val nameIndex = cursor.getColumnIndex(android.provider.CallLog.Calls.CACHED_NAME)
        val numberIndex = cursor.getColumnIndex(android.provider.CallLog.Calls.NUMBER)
        val name = if (nameIndex >= 0) cursor.getString(nameIndex) else null
        val number = if (numberIndex >= 0) cursor.getString(numberIndex) else null
        name?.takeIf { it.isNotBlank() } ?: number?.takeIf { it.isNotBlank() }
      }
    } catch (_: SecurityException) {
      null
    }
  }

  /** True when a contact with a photo/message history exists for that number. */
  fun isKnownContact(context: Context?, nameOrNumber: String?): Boolean {
    if (context == null || nameOrNumber.isNullOrBlank()) return false
    val uri = Uri.withAppendedPath(
      ContactsContract.CommonDataKinds.Phone.CONTENT_FILTER_URI,
      Uri.encode(nameOrNumber),
    )
    return try {
      context.contentResolver.query(uri, arrayOf(ContactsContract.Contacts._ID), null, null, null)
        ?.use { it.moveToFirst() } ?: false
    } catch (_: SecurityException) {
      false
    }
  }
}
