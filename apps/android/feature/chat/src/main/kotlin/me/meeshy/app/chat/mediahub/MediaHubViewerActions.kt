package me.meeshy.app.chat.mediahub

import kotlinx.coroutines.flow.StateFlow
import me.meeshy.app.chat.NOTHING_GONE
import me.meeshy.app.chat.unlessGone
import me.meeshy.sdk.model.mediahub.MediaHubItem
import me.meeshy.ui.component.viewer.ImageViewerActions
import me.meeshy.ui.component.viewer.WatchOnlyViewerActions

/**
 * Les actions des visionneuses du hub (#24445, iOS `MediaHubGalleryCover`) : regarder seulement, et « Ajouter au Kernel »
 * pour la page montrée, par l'adresse que la visionneuse charge ([urlOf]) et sous la loi du hub
 * ([ConversationMediaHubViewModel.kernelKeepRequest]). Une page hors de [pages], ou d'un message retiré depuis ([gone]),
 * n'a pas de verbe.
 */
internal fun mediaHubViewerActions(
    pages: List<MediaHubItem>,
    urlOf: (MediaHubItem) -> String?,
    hub: ConversationMediaHubViewModel,
    isEndToEnd: Boolean,
    gone: StateFlow<Set<String>> = NOTHING_GONE,
): ImageViewerActions = WatchOnlyViewerActions { page ->
    pages.getOrNull(page)?.let { item -> hub.kernelKeepRequest(item, urlOf(item), isEndToEnd)?.unlessGone(item.messageId, gone) }
}
