package me.meeshy.app.chat

import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.GalleryPage
import me.meeshy.ui.component.video.MeeshyVideoViewer
import me.meeshy.ui.component.viewer.GalleryImageSaver
import me.meeshy.ui.component.viewer.GalleryMediaSharer
import me.meeshy.ui.component.viewer.ImageViewerExit
import me.meeshy.ui.component.viewer.ImageViewerExits
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.R as UiR

/**
 * La vidéo plein écran d'une conversation (fil, fiche des médias) : le lecteur de Meeshy, et — quand le porteur laisse
 * sortir la pièce ([mayLeave]) — son menu ⋯ avec Enregistrer et Partager, comme la photo voisine. Pendant une sortie le
 * menu le montre ; l'enregistrement se dit par un toast, un partage manqué par une vibration d'erreur.
 */
@Composable
internal fun ChatVideoViewer(
    mediaUrl: String,
    secure: Boolean,
    mayLeave: Boolean,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberMeeshyHaptics()
    val saved = stringResource(R.string.image_saved_to_gallery)
    val failed = stringResource(R.string.image_save_failed)
    val shareTitle = stringResource(UiR.string.viewer_share_outside)
    var busy by remember(mediaUrl) { mutableStateOf(false) }
    val exits = remember(secure, mayLeave) {
        ImageViewerExits.offered(isExportable = mayLeave && !secure, canSave = GalleryImageSaver.isSupported, canShare = true)
    }
    MeeshyVideoViewer(
        mediaUrl = mediaUrl,
        onDismiss = onDismiss,
        secure = secure,
        exits = exits,
        isBusy = busy,
        onExit = { exit ->
            if (!busy) {
                busy = true
                scope.launch {
                    when (exit) {
                        ImageViewerExit.Save -> {
                            val result = GalleryImageSaver.save(context, mediaUrl, mimeHint = GalleryPage.VIDEO_SAVE_MIME_HINT)
                            Toast.makeText(context, if (result.isSuccess) saved else failed, Toast.LENGTH_SHORT).show()
                        }
                        ImageViewerExit.Share -> if (GalleryMediaSharer.share(context, mediaUrl, shareTitle).isFailure) haptics.error()
                    }
                    busy = false
                }
            }
        },
    )
}
