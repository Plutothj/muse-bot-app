package expo.modules.museagent

/**
 * Hard, prompt-proof safety boundary. The model cannot bypass these checks
 * because they run in Kotlin before any gesture is dispatched.
 */
object NativeSafetyGuard {

  /** Packages that may never be automated. */
  private val PACKAGE_BLACKLIST = setOf(
    "com.android.settings",
    "com.android.packageinstaller",
    "com.google.android.packageinstaller",
    "com.android.vending"
  )

  /** Text that marks a destructive / irreversible action. */
  private val DANGER_PATTERN = Regex(
    "(确认支付|立即付款|免密支付|转账|发红包|确认下单|提交订单|移除设备|注销|卸载|清空数据|恢复出厂|授权登录)",
    RegexOption.IGNORE_CASE
  )

  fun isPackageAllowed(packageName: String?): Boolean {
    if (packageName.isNullOrBlank()) return false
    return PACKAGE_BLACKLIST.none { packageName == it || packageName.startsWith("$it.") }
  }

  fun isNodeTextDangerous(text: String?): Boolean {
    if (text.isNullOrBlank()) return false
    return DANGER_PATTERN.containsMatchIn(text)
  }

  /** True when the node looks like a password field: always hand back to the user. */
  fun isPasswordField(isPassword: Boolean, inputType: Int): Boolean {
    if (isPassword) return true
    val variation = inputType and android.text.InputType.TYPE_MASK_VARIATION
    val cls = inputType and android.text.InputType.TYPE_MASK_CLASS
    return cls == android.text.InputType.TYPE_CLASS_TEXT &&
      (variation == android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD ||
        variation == android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD ||
        variation == android.text.InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD)
  }
}
