package expo.modules.museagent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Observe -> Guard -> Act loop. Every gesture passes NativeSafetyGuard first,
 * and the floating control bar shows a one-tap emergency stop.
 */
class MuseAccessibilityService : AccessibilityService() {

  companion object {
    private var instance: MuseAccessibilityService? = null
    private var floatingBar: FloatingControlBar? = null
    private const val MAX_STEPS = 15
    private val sessionActive = AtomicBoolean(false)

    fun isEnabled(context: Context?): Boolean {
      if (instance != null) return true
      if (context == null) return false
      val master = Settings.Secure.getInt(
        context.contentResolver,
        Settings.Secure.ACCESSIBILITY_ENABLED,
        0,
      )
      if (master != 1) return false
      val enabled = Settings.Secure.getString(
        context.contentResolver,
        Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
      ) ?: return false
      val prefix = "${context.packageName}/"
      return enabled.split(':').any { it.startsWith(prefix) }
    }

    fun readCompressedTree(context: Context?): Map<String, Any?>? {
      val service = instance ?: return null
      val root = service.rootInActiveWindow ?: return null
      if (!NativeSafetyGuard.isPackageAllowed(root.packageName?.toString())) return null

      val nodes = UiTreeCompressor.compress(root)
      return mapOf(
        "packageName" to (root.packageName?.toString() ?: ""),
        "screenHash" to UiTreeCompressor.screenHash(nodes),
        "nodes" to nodes.map {
          mapOf(
            "id" to it.id,
            "type" to it.type,
            "text" to it.text,
            "bounds" to it.bounds.toList(),
            "clickable" to it.clickable,
            "editable" to it.editable,
            "scrollable" to it.scrollable,
            "checkable" to it.checkable
          )
        }
      )
    }

    fun runActions(context: Context?, actions: List<Map<String, Any?>>): Map<String, Any?> {
      val service = instance ?: return mapOf("ok" to false, "steps" to 0)

      if (actions.size > MAX_STEPS) {
        return mapOf("ok" to false, "steps" to 0, "reason" to "超出最大步数 $MAX_STEPS")
      }

      sessionActive.set(true)
      var steps = 0
      var lastHash: String? = null

      // The emergency-stop pill is mandatory whenever the agent is driving
      // the screen: it is the user's only way to abort mid-task.
      showFloatingBar(context, "Muse 正在操作")

      try {
        for (action in actions) {
          if (!sessionActive.get()) break

          val root = service.rootInActiveWindow
          val packageName = root?.packageName?.toString()

          // Package blacklist: never drive settings, installers or finance apps.
          if (!NativeSafetyGuard.isPackageAllowed(packageName)) {
            return mapOf("ok" to false, "steps" to steps, "reason" to "该应用禁止自动化：$packageName")
          }

          val hash = root?.let { UiTreeCompressor.screenHash(UiTreeCompressor.compress(it)) }
          // Two identical frames in a row means the tap did nothing: stop and ask a human.
          if (hash != null && hash == lastHash) {
            return mapOf("ok" to false, "steps" to steps, "reason" to "界面无变化，已暂停并交还用户")
          }
          lastHash = hash

          when (action["action"]) {
            "open_app" -> {
              val pkg = action["packageName"] as? String ?: continue
              val intent = context?.packageManager?.getLaunchIntentForPackage(pkg) ?: continue
              intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
              context.startActivity(intent)
            }
            "click_node" -> {
              val id = (action["nodeId"] as? Number)?.toInt() ?: continue
              val node = findNodeById(root, id) ?: continue
              // Danger keywords: block and hand the last step to the user.
              if (NativeSafetyGuard.isNodeTextDangerous(node.text?.toString())) {
                return mapOf("ok" to false, "steps" to steps, "reason" to "高危操作已被拦截，请本人点击")
              }
              if (NativeSafetyGuard.isPasswordField(node.isPassword, node.inputType)) {
                return mapOf("ok" to false, "steps" to steps, "reason" to "密码输入框需本人操作")
              }
              node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            }
            "type_text" -> {
              val id = (action["nodeId"] as? Number)?.toInt() ?: continue
              val text = action["text"] as? String ?: continue
              val node = findNodeById(root, id) ?: continue
              if (NativeSafetyGuard.isPasswordField(node.isPassword, node.inputType)) {
                return mapOf("ok" to false, "steps" to steps, "reason" to "密码输入框需本人操作")
              }
              val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
              }
              node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            }
            "global" -> {
              when (action["key"]) {
                "BACK" -> service.performGlobalAction(GLOBAL_ACTION_BACK)
                "HOME" -> service.performGlobalAction(GLOBAL_ACTION_HOME)
                "RECENTS" -> service.performGlobalAction(GLOBAL_ACTION_RECENTS)
              }
            }
            "swipe" -> {
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                val path = Path().apply {
                  moveTo((action["startX"] as? Number)?.toFloat() ?: 0f, (action["startY"] as? Number)?.toFloat() ?: 0f)
                  lineTo((action["endX"] as? Number)?.toFloat() ?: 0f, (action["endY"] as? Number)?.toFloat() ?: 0f)
                }
                val stroke = GestureDescription.StrokeDescription(path, 0, (action["durationMs"] as? Number)?.toLong() ?: 300)
                service.dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
              }
            }
            "wait" -> Thread.sleep((action["durationMs"] as? Number)?.toLong() ?: 500)
            "request_human_takeover" -> return mapOf("ok" to true, "steps" to steps, "reason" to "已交还用户")
            "done" -> return mapOf("ok" to true, "steps" to steps)
          }
          steps += 1
          floatingBar?.update("Muse 正在操作 · $steps/${actions.size} 步")
          // Debounce: let the screen settle before the next observation.
          Thread.sleep(700)
        }
      } finally {
        sessionActive.set(false)
        hideFloatingBar()
      }

      return mapOf("ok" to true, "steps" to steps)
    }

    fun stopSession() {
      sessionActive.set(false)
      hideFloatingBar()
    }

    private fun showFloatingBar(context: Context?, label: String) {
      val ctx = context ?: return
      val bar = floatingBar ?: FloatingControlBar(ctx).also { floatingBar = it }
      // Emergency stop: abort the queue immediately and drop execution rights.
      bar.show {
        sessionActive.set(false)
        hideFloatingBar()
      }
      bar.update(label)
    }

    private fun hideFloatingBar() {
      floatingBar?.hide()
      floatingBar = null
    }

    private fun findNodeById(root: AccessibilityNodeInfo?, id: Int): AccessibilityNodeInfo? {
      if (root == null) return null
      var found: AccessibilityNodeInfo? = null
      var counter = 0
      fun visit(node: AccessibilityNodeInfo) {
        if (found != null) return
        counter += 1
        if (counter == id) { found = node; return }
        for (i in 0 until node.childCount) node.getChild(i)?.let { visit(it) }
      }
      visit(root)
      return found
    }
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // Passive: the agent polls on demand rather than streaming every event.
  }

  override fun onInterrupt() {
    sessionActive.set(false)
    hideFloatingBar()
  }

  override fun onDestroy() {
    instance = null
    hideFloatingBar()
    super.onDestroy()
  }
}
