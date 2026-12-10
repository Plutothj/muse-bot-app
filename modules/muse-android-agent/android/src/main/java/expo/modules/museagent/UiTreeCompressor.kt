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
    return compressWithNodes(root).first
  }

  /**
   * Returns both the compressed node list and an id -> AccessibilityNodeInfo map
   * built during the exact same traversal, so `click_node` / `type_text` always
   * resolve the exact node the model observed.
   */
  fun compressWithNodes(
    root: AccessibilityNodeInfo?,
  ): Pair<List<CompressedNode>, Map<Int, AccessibilityNodeInfo>> {
    if (root == null) return emptyList<CompressedNode>() to emptyMap()
    val out = ArrayList<CompressedNode>()
    val nodeMap = HashMap<Int, AccessibilityNodeInfo>()
    var nextId = 1
    walk(root, out, nodeMap) { nextId++ }
    return out to nodeMap
  }

  private fun walk(
    node: AccessibilityNodeInfo,
    out: MutableList<CompressedNode>,
    nodeMap: MutableMap<Int, AccessibilityNodeInfo>,
    next: () -> Int
  ) {
    val text = node.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
      ?: node.contentDescription?.toString()?.trim()?.takeIf { it.isNotEmpty() }

    val interesting = node.isClickable || node.isEditable || node.isScrollable ||
      node.isCheckable || text != null

    if (interesting && node.isVisibleToUser) {
      val rect = android.graphics.Rect()
      node.getBoundsInScreen(rect)
      val id = next()
      nodeMap[id] = node
      out.add(
        CompressedNode(
          id = id,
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
      node.getChild(i)?.let { walk(it, out, nodeMap, next) }
    }
  }

  fun screenHash(nodes: List<CompressedNode>): String {
    val signature = nodes.joinToString("|") { "${it.type}:${it.text}:${it.bounds.joinToString(",")}" }
    val digest = MessageDigest.getInstance("SHA-1").digest(signature.toByteArray())
    return digest.take(3).joinToString("") { "%02x".format(it) }
  }
}
