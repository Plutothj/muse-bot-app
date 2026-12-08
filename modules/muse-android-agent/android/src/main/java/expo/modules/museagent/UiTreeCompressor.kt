package expo.modules.museagent

import android.view.accessibility.AccessibilityNodeInfo
import java.security.MessageDigest

data class CompressedNode(
  val id: Int,
  val type: String,
  val text: String?,
  val bounds: IntArray,
  val clickable: Boolean,
  val editable: Boolean,
  val scrollable: Boolean,
  val checkable: Boolean,
  val isPassword: Boolean
)

/**
 * Compresses the live accessibility tree to only actionable nodes with short
 * integer ids, cutting prompt size by roughly 80% versus a raw dump.
 */
object UiTreeCompressor {

  fun compress(root: AccessibilityNodeInfo?): List<CompressedNode> {
    if (root == null) return emptyList()
    val out = ArrayList<CompressedNode>()
    var nextId = 1
    walk(root, out) { nextId++ }
    return out
  }

  private fun walk(
    node: AccessibilityNodeInfo,
    out: MutableList<CompressedNode>,
    next: () -> Int
  ) {
    val text = node.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
      ?: node.contentDescription?.toString()?.trim()?.takeIf { it.isNotEmpty() }

    val interesting = node.isClickable || node.isEditable || node.isScrollable ||
      node.isCheckable || text != null

    if (interesting && node.isVisibleToUser) {
      val rect = android.graphics.Rect()
      node.getBoundsInScreen(rect)
      out.add(
        CompressedNode(
          id = next(),
          type = node.className?.toString()?.substringAfterLast('.') ?: "View",
          text = text,
          bounds = intArrayOf(rect.left, rect.top, rect.right, rect.bottom),
          clickable = node.isClickable,
          editable = node.isEditable,
          scrollable = node.isScrollable,
          checkable = node.isCheckable,
          isPassword = node.isPassword
        )
      )
    }

    for (i in 0 until node.childCount) {
      node.getChild(i)?.let { walk(it, out, next) }
    }
  }

  fun screenHash(nodes: List<CompressedNode>): String {
    val signature = nodes.joinToString("|") { "${it.type}:${it.text}:${it.bounds.joinToString(",")}" }
    val digest = MessageDigest.getInstance("SHA-1").digest(signature.toByteArray())
    return digest.take(3).joinToString("") { "%02x".format(it) }
  }
}
