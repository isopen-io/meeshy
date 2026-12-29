package me.meeshy.app.feed

import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.ui.component.composer.ComposerPickedMedia

/** Une pièce dont la copie est immédiate : ce qu'un test pose quand le temps de la copie n'est pas son sujet. */
internal fun PostCommentsViewModel.attachMedia(item: MediaUploadItem) =
    attachPicked(listOf(ComposerPickedMedia(described = ComposerPickedMedia.Description(item.fileName, item.mimeType), read = { item })))
