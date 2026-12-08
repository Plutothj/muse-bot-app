package expo.modules.museagent

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.annotation.RequiresApi

/**
 * Quick Settings tiles ("问 Muse" / "识屏记一笔").
 *
 * These exist so the agent is reachable in one gesture from anywhere, including
 * over a full-screen app where the launcher is not available. Each tile opens
 * the app with a deep link that the router already understands; the tile itself
 * never talks to the network, because a tile tap must return instantly.
 */
@RequiresApi(Build.VERSION_CODES.N)
class MuseQuickTileService : TileService() {

  override fun onStartListening() {
    super.onStartListening()
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      label = "问 Muse"
      updateTile()
    }
  }

  override fun onClick() {
    super.onClick()
    openApp(MUSE_DEEPLINK_ASK)
  }

  private fun openApp(uri: String) {
    val intent = Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uri)).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      // Android 14 requires the PendingIntent path when the device is locked.
      val pending = PendingIntent.getActivity(
        this,
        0,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      startActivityAndCollapse(pending)
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(intent)
    }
  }

  companion object {
    /** Opens the chat with the composer focused. */
    const val MUSE_DEEPLINK_ASK = "museapp://chat?focus=composer"
    /** Opens the chat with a screenshot-capture prompt prefilled. */
    const val MUSE_DEEPLINK_CAPTURE = "museapp://chat?intent=screen-capture"
  }
}

/**
 * Second tile: "识屏记一笔".
 *
 * Kept separate from the ask tile so the user can place only the one they use;
 * both are declared in the manifest by the config plugin.
 */
@RequiresApi(Build.VERSION_CODES.N)
class MuseCaptureTileService : TileService() {

  override fun onStartListening() {
    super.onStartListening()
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      label = "识屏记一笔"
      updateTile()
    }
  }

  override fun onClick() {
    super.onClick()
    val intent = Intent(
      Intent.ACTION_VIEW,
      android.net.Uri.parse(MuseQuickTileService.MUSE_DEEPLINK_CAPTURE),
    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val pending = PendingIntent.getActivity(
        this,
        0,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      startActivityAndCollapse(pending)
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(intent)
    }
  }
}
