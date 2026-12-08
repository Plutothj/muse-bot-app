package expo.modules.museagent

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Floating "Muse is driving" pill with a one-tap emergency stop.
 *
 * Uses TYPE_ACCESSIBILITY_OVERLAY: the accessibility service may draw this
 * without the separate "draw over other apps" grant, which is exactly why the
 * spec mandates it over a SYSTEM_ALERT_WINDOW overlay.
 */
class FloatingControlBar(private val context: Context) {

  companion object {
    private const val HEIGHT_DP = 40
    private const val MARGIN_TOP_DP = 12
    private const val BG_COLOR = 0xE61A1D24.toInt()
    private const val STOP_COLOR = 0xFFEF4444.toInt()
    private const val LABEL_COLOR = Color.WHITE
  }

  private var view: View? = null
  private val windowManager =
    context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager

  private var label: TextView? = null
  private var params: WindowManager.LayoutParams? = null

  fun show(onStop: () -> Unit) {
    if (view != null) return
    val wm = windowManager ?: return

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
      text = "Muse 正在操作"
      setTextColor(LABEL_COLOR)
      textSize = 12f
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
      setOnClickListener { onStop() }
    }

    bar.addView(dot)
    bar.addView(
      label,
      LinearLayout.LayoutParams(
        0,
        LinearLayout.LayoutParams.WRAP_CONTENT,
        1f
      )
    )
    bar.addView(stop)

    val lp = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      dp(HEIGHT_DP),
      WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      android.graphics.PixelFormat.TRANSLUCENT
    ).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      y = dp(MARGIN_TOP_DP)
    }

    try {
      wm.addView(bar, lp)
      view = bar
      params = lp
    } catch (e: Exception) {
      view = null
      params = null
    }
  }

  /** Updates the step counter shown in the pill, e.g. "正在操作 美团 · 3/8 步". */
  fun update(text: String) {
    val wm = windowManager ?: return
    val current = view ?: return
    label?.text = text
    try {
      wm.updateViewLayout(current, params)
    } catch (_: Exception) {
      // Layout update is cosmetic.
    }
  }

  fun hide() {
    val wm = windowManager ?: return
    val current = view ?: return
    try {
      wm.removeView(current)
    } catch (_: Exception) {
      // Already detached.
    }
    view = null
    label = null
    params = null
  }

  fun isShowing(): Boolean = view != null
}
