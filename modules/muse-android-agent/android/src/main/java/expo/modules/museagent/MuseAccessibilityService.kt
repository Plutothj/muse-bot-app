package expo.modules.museagent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Observe -> Guard -> Act loop. Every gesture passes NativeSafetyGuard first,
 * and the floating control bar shows a one-tap emergency stop.
 */
class MuseAccessibilityService : AccessibilityService() {

  companion object {
    @Volatile
    private var instance: MuseAccessibilityService? = null
    private var floatingBar: FloatingControlBar? = null
    private const val MAX_STEPS = 15
    private const val SESSION_IDLE_TIMEOUT_MS = 45_000L
    private val sessionActive = AtomicBoolean(false)
    private val userStoppedSession = AtomicBoolean(false)
    private var totalSessionSteps = 0
    private val idleHandler = Handler(Looper.getMainLooper())
    private val idleHideRunnable = Runnable { endSession(returnToApp = false) }

    private fun refreshIdleTimer() {
      idleHandler.removeCallbacks(idleHideRunnable)
      idleHandler.postDelayed(idleHideRunnable, SESSION_IDLE_TIMEOUT_MS)
    }

    private fun cancelIdleTimer() {
      idleHandler.removeCallbacks(idleHideRunnable)
    }

    private fun isSettingsEnabled(context: Context?): Boolean {
      if (context == null) return false
      try {
        val manager = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
        val list = manager?.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
        if (list != null && list.any { it.resolveInfo?.serviceInfo?.packageName == context.packageName }) {
          return true
        }
      } catch (_: Throwable) {
      }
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

    fun isEnabled(context: Context?): Boolean {
      if (instance != null) return true
      return isSettingsEnabled(context)
    }

    fun getState(context: Context?): Map<String, Any?> {
      val settingsEnabled = isSettingsEnabled(context)
      val service = instance
      val activePackage = try {
        service?.rootInActiveWindow?.packageName?.toString()
      } catch (_: Throwable) {
        null
      }
      return mapOf(
        "settingsEnabled" to settingsEnabled,
        "serviceConnected" to (service != null),
        "activePackage" to activePackage,
      )
    }

    fun readCompressedTree(context: Context?): Map<String, Any?>? {
      val service = instance ?: return null
      val root = service.rootInActiveWindow ?: return null
      if (!NativeSafetyGuard.isPackageAllowed(root.packageName?.toString())) return null

      if (floatingBar?.isShowing() == true) {
        refreshIdleTimer()
        if (!sessionActive.get()) {
          floatingBar?.update("Muse 正在观察界面…")
        }
      }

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

    private fun dispatchTap(service: MuseAccessibilityService, x: Float, y: Float, durationMs: Long = 80L): Boolean {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
      val path = Path().apply { moveTo(x, y) }
      val stroke = GestureDescription.StrokeDescription(path, 0, durationMs)
      return service.dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    private fun clickNodeOrParent(service: MuseAccessibilityService, node: AccessibilityNodeInfo): Boolean {
      var cursor: AccessibilityNodeInfo? = node
      var depth = 0
      while (cursor != null && depth < 4) {
        if (cursor.isClickable && cursor.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
          return true
        }
        cursor = cursor.parent
        depth += 1
      }
      if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
      val rect = Rect()
      node.getBoundsInScreen(rect)
      if (!rect.isEmpty) {
        return dispatchTap(service, rect.exactCenterX(), rect.exactCenterY())
      }
      return false
    }

    fun runActions(context: Context?, actions: List<Map<String, Any?>>): Map<String, Any?> {
      val service = instance ?: return mapOf(
        "ok" to false,
        "steps" to 0,
        "reason" to if (isSettingsEnabled(context)) {
          "无障碍开关已开但服务未连接（可能被系统省电回收），请在系统无障碍设置中关闭再重新开启 Muse"
        } else {
          "无障碍服务未开启，请先前往系统设置开启「Muse 自动化」"
        },
      )

      if (actions.size > MAX_STEPS) {
        return mapOf("ok" to false, "steps" to 0, "reason" to "超出最大步数 $MAX_STEPS")
      }

      if (userStoppedSession.compareAndSet(true, false)) {
        return mapOf(
          "ok" to false,
          "steps" to 0,
          "reason" to "用户已点击急停，已停止自动操作，请向用户汇报当前状态",
        )
      }

      sessionActive.set(true)
      var steps = 0
      var lastHash: String? = null
      var consecutiveStalls = 0
      var terminalAction: String? = null

      // Keep the floating capsule alive across consecutive cloud-driven tool calls
      // instead of hiding/re-adding it at the end of every 1-step batch.
      cancelIdleTimer()
      showFloatingBar(service, "Muse 正在操作 · 第 ${totalSessionSteps + 1} 步")
      refreshIdleTimer()

      try {
        for (action in actions) {
          if (!sessionActive.get()) {
            terminalAction = "user_stopped"
            break
          }

          val kind = action["action"] as? String ?: ""
          val isInteractiveUiAction = kind == "click_node" || kind == "tap" || kind == "type_text" || kind == "swipe"

          val root = service.rootInActiveWindow
          val packageName = root?.packageName?.toString()

          // Enforce package blacklist only on UI-driving actions when an active window exists.
          // Navigation actions (`open_app`, `global`, `wait`, `done`) must still work even if
          // `rootInActiveWindow` is null or transitioning away from Settings.
          if (isInteractiveUiAction) {
            if (root == null) {
              return mapOf(
                "ok" to false,
                "steps" to steps,
                "reason" to "当前界面节点未就绪，请先 wait 或 read_ui_tree 后再试",
                "afterScreen" to readCompressedTree(service),
              )
            }
            if (!NativeSafetyGuard.isPackageAllowed(packageName)) {
              return mapOf(
                "ok" to false,
                "steps" to steps,
                "reason" to "该应用禁止自动化：$packageName",
              )
            }
          }

          val compressedPair = if (root != null) UiTreeCompressor.compressWithNodes(root) else null
          val hash = compressedPair?.let { UiTreeCompressor.screenHash(it.first) }

          if (isInteractiveUiAction && hash != null && hash == lastHash) {
            consecutiveStalls += 1
            if (consecutiveStalls >= 2) {
              return mapOf(
                "ok" to false,
                "steps" to steps,
                "reason" to "界面连续两次无变化，已暂停并交还用户",
                "afterScreen" to readCompressedTree(service),
              )
            }
          } else {
            consecutiveStalls = 0
          }
          if (hash != null) lastHash = hash

          when (kind) {
            "open_app" -> {
              val pkg = action["packageName"] as? String
                ?: return mapOf("ok" to false, "steps" to steps, "reason" to "open_app 缺少 packageName")
              val pm = service.packageManager ?: context?.packageManager
              val intent = pm?.getLaunchIntentForPackage(pkg)
                ?: return mapOf("ok" to false, "steps" to steps, "reason" to "未找到可启动应用：$pkg")
              intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              // Launching via AccessibilityService bypasses Android 10+ BAL restrictions.
              service.startActivity(intent)
              steps += 1
              totalSessionSteps += 1
              floatingBar?.update("Muse 正在操作 · 第 $totalSessionSteps 步")
              refreshIdleTimer()
              Thread.sleep(1500)
              continue
            }
            "click_node" -> {
              val id = (action["nodeId"] as? Number)?.toInt()
                ?: return mapOf("ok" to false, "steps" to steps, "reason" to "click_node 缺少 nodeId")
              val node = compressedPair?.second?.get(id)
                ?: return mapOf(
                  "ok" to false,
                  "steps" to steps,
                  "reason" to "未找到节点 #$id，请先 read_ui_tree 获取最新节点",
                  "afterScreen" to readCompressedTree(service),
                )
              // Danger keywords: block and hand the last step to the user.
              if (NativeSafetyGuard.isNodeTextDangerous(node.text?.toString() ?: node.contentDescription?.toString())) {
                return mapOf("ok" to false, "steps" to steps, "reason" to "高危操作已被拦截，请本人点击")
              }
              if (NativeSafetyGuard.isPasswordField(node.isPassword, node.inputType)) {
                return mapOf("ok" to false, "steps" to steps, "reason" to "密码输入框需本人操作")
              }
              if (!clickNodeOrParent(service, node)) {
                return mapOf(
                  "ok" to false,
                  "steps" to steps,
                  "reason" to "节点 #$id 点击未生效，请尝试坐标 tap 或请求人工接管",
                  "afterScreen" to readCompressedTree(service),
                )
              }
            }
            "tap" -> {
              val x = (action["x"] as? Number)?.toFloat()
              val y = (action["y"] as? Number)?.toFloat()
              if (x == null || y == null) {
                return mapOf("ok" to false, "steps" to steps, "reason" to "tap 缺少 x/y 坐标")
              }
              dispatchTap(service, x, y)
            }
            "type_text" -> {
              val id = (action["nodeId"] as? Number)?.toInt()
                ?: return mapOf("ok" to false, "steps" to steps, "reason" to "type_text 缺少 nodeId")
              val text = action["text"] as? String
                ?: return mapOf("ok" to false, "steps" to steps, "reason" to "type_text 缺少 text")
              val node = compressedPair?.second?.get(id)
                ?: return mapOf(
                  "ok" to false,
                  "steps" to steps,
                  "reason" to "未找到输入框节点 #$id",
                  "afterScreen" to readCompressedTree(service),
                )
              if (NativeSafetyGuard.isPasswordField(node.isPassword, node.inputType)) {
                return mapOf("ok" to false, "steps" to steps, "reason" to "密码输入框需本人操作")
              }
              node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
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
                else -> return mapOf("ok" to false, "steps" to steps, "reason" to "不支持的全局按键：${action["key"]}")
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
            "wait" -> Thread.sleep((action["durationMs"] as? Number)?.toLong() ?: 800)
            "request_human_takeover" -> {
              terminalAction = "request_human_takeover"
              return mapOf(
                "ok" to true,
                "steps" to steps,
                "reason" to "已交还用户",
                "afterScreen" to readCompressedTree(service),
              )
            }
            "done" -> {
              terminalAction = "done"
              return mapOf(
                "ok" to true,
                "steps" to steps,
                "afterScreen" to readCompressedTree(service),
              )
            }
            else -> return mapOf("ok" to false, "steps" to steps, "reason" to "未知动作类型：$kind")
          }
          steps += 1
          totalSessionSteps += 1
          floatingBar?.update("Muse 正在操作 · 第 $totalSessionSteps 步")
          refreshIdleTimer()
          // Debounce: let the screen settle before the next observation.
          Thread.sleep(750)
        }
      } finally {
        sessionActive.set(false)
        when {
          terminalAction == "done" -> endSession(returnToApp = true)
          terminalAction == "request_human_takeover" ||
            terminalAction == "user_stopped" ||
            userStoppedSession.get() -> endSession(returnToApp = false)
          else -> {
            // Intermediate tool call completed; keep the capsule visible while the
            // cloud model inspects afterScreen and decides the next step.
            floatingBar?.update("Muse 思考下一步…（已执行 $totalSessionSteps 步）")
            refreshIdleTimer()
          }
        }
      }

      return mapOf(
        "ok" to true,
        "steps" to steps,
        "afterScreen" to readCompressedTree(service),
      )
    }

    fun bringMuseToForeground(context: Context?): Boolean {
      val service = instance
      val ctx = service ?: context ?: return false
      return try {
        val intent = ctx.packageManager?.getLaunchIntentForPackage(ctx.packageName) ?: return false
        intent.addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
            Intent.FLAG_ACTIVITY_SINGLE_TOP,
        )
        ctx.startActivity(intent)
        true
      } catch (_: Throwable) {
        false
      }
    }

    fun endSession(returnToApp: Boolean = false) {
      cancelIdleTimer()
      sessionActive.set(false)
      totalSessionSteps = 0
      hideFloatingBar()
      if (returnToApp) {
        bringMuseToForeground(instance)
      }
    }

    fun stopSession() {
      userStoppedSession.set(true)
      endSession(returnToApp = false)
    }

    private fun showFloatingBar(context: Context?, label: String) {
      val ctx = context ?: return
      val bar = floatingBar ?: FloatingControlBar(ctx).also { floatingBar = it }
      // Emergency stop: abort the queue immediately and drop execution rights.
      bar.show {
        stopSession()
      }
      bar.update(label)
    }

    private fun hideFloatingBar() {
      cancelIdleTimer()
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
    cancelIdleTimer()
    sessionActive.set(false)
    totalSessionSteps = 0
    hideFloatingBar()
  }

  override fun onDestroy() {
    instance = null
    cancelIdleTimer()
    totalSessionSteps = 0
    hideFloatingBar()
    super.onDestroy()
  }
}
