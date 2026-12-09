package me.meeshy.app.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.ui.component.composer.ComposerStickerPick

/**
 * #22970 — le sticker choisi au composeur d'un commentaire part d'un geste (web `onSendSticker`) : son PNG entre au cache
 * des pièces (`MediaIntake`, effacé après l'envoi comme toute pièce), puis [send] le monte et poste sa recette avec lui.
 */
@Composable
internal fun rememberCommentStickerSend(send: (MediaUploadItem, MessageSticker?) -> Unit): (ComposerStickerPick) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val deliver by rememberUpdatedState(send)
    return remember<(ComposerStickerPick) -> Unit>(context, scope) {
        { pick ->
            scope.launch {
                withContext(Dispatchers.IO) { MediaIntake.adopt(pick.file, context.cacheDir, pick.file.name, pick.mimeType) }
                    ?.let { item -> deliver(item, pick.sticker) }
            }
        }
    }
}
