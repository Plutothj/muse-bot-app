package expo.modules.museagent

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Floating "Muse is driving" pill with a one-tap emergency stop.
 *
 * Uses TYPE_ACCESSIBILITY_OVERLAY first (no separate overlay grant needed),
 * falling back to TYPE_APPLICATION_OVERLAY if granted and needed.
 */
class FloatingControlBar(private val context: Context) {

  companion object {
    private const val HEIGHT_DP = 40
    private const val EXTRA_MARGIN_TOP_DP = 8
    private const val BG_COLOR = 0xE61A1D24.toInt()
    private const val STOP_COLOR = 0xFFEF4444.toInt()
    private const val LABEL_COLOR = Color.WHITE
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private var view: View? = null
  private val windowManager =
    context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager

  private var label: TextView? = null
  private var params: WindowManager.LayoutParams? = null
  private var pendingLabel: String? = null
  @Volatile
  private var stopCallback: (() -> Unit)? = null

  private fun runOnMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      block()
    } else {
      mainHandler.post(block)
    }
  }

  private fun topMarginPx(density: Float): Int {
    val resId = context.resources.getIdentifier("status_bar_height", "dimen", "android")
    val statusBarHeight = if (resId > 0) context.resources.getDimensionPixelSize(resId) else (28 * density).toInt()
    return statusBarHeight + (EXTRA_MARGIN_TOP_DP * density).toInt()
  }

  fun show(onStop: () -> Unit) {
    stopCallback = onStop
    runOnMain {
      if (view != null) {
        pendingLabel?.let { label?.text = it }
        return@runOnMain
      }
      val wm = windowManager ?: return@runOnMain

      val density = context.resources.displayMetrics.density
      fun dp(value: Int) = (value * density).toInt()

      val bar = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(14), 0, dp(6), 0)
        background = GradientDrawable().apply {
          cornerRadius = dp(HEIGHT_DP / 2).toFloat()
          setColor(BG_COLOR)
        }
      }

      val dot = View(context).apply {
        val dotSize = dp(7)
        layoutParams = LinearLayout.LayoutParams(dotSize, dotSize).apply { rightMargin = dp(8) }
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(0xFF34D399.toInt())
        }
      }

      label = TextView(context).apply {
        text = pendingLabel ?: "Muse 正在操作"
        setTextColor(LABEL_COLOR)
        textSize = 12f
        setPadding(0, 0, dp(10), 0)
      }

      val stop = TextView(context).apply {
        text = "急停"
        setTextColor(Color.WHITE)
        textSize = 12f
        setPadding(dp(12), dp(6), dp(12), dp(6))
        background = GradientDrawable().apply {
          cornerRadius = dp(16).toFloat()
          setColor(STOP_COLOR)
        }
        setOnClickListener { stopCallback?.invoke() }
      }

      bar.addView(dot)
      bar.addView(
        label,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT,
        )
      )
      bar.addView(stop)

      val lp = WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        dp(HEIGHT_DP),
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
          WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
          WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        android.graphics.PixelFormat.TRANSLUCENT
      ).apply {
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        y = topMarginPx(density)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
      }

      val attached = try {
        wm.addView(bar, lp)
        true
      } catch (_: Throwable) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Settings.canDrawOverlays(context)) {
          try {
            lp.type = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            wm.addView(bar, lp)
            true
          } catch (_: Throwable) {
            false
          }
        } else {
          false
        }
      }

      if (attached) {
        view = bar
        params = lp
        pendingLabel?.let { label?.text = it }
      } else {
        view = null
        label = null
        params = null
      }
    }
  }

  /** Updates the step counter shown in the pill, e.g. "Muse 正在操作 · 第 3 步". */
  fun update(text: String) {
    pendingLabel = text
    runOnMain {
      val wm = windowManager ?: return@runOnMain
      val current = view ?: return@runOnMain
      try {
        label?.text = text
        wm.updateViewLayout(current, params)
      } catch (_: Throwable) {
        // Layout update is cosmetic.
      }
    }
  }

  fun hide() {
    pendingLabel = null
    stopCallback = null
    runOnMain {
      val wm = windowManager ?: return@runOnMain
      val current = view ?: return@runOnMain
      try {
        wm.removeView(current)
      } catch (_: Throwable) {
        // Already detached.
      }
      view = null
      label = null
      params = null
    }
  }

  fun isShowing(): Boolean = view != null
}
