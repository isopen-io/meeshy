package me.meeshy.ui.component.viewer

import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer

/**
 * **Un plein écran sans fil monté** (iOS `MediaHubGalleryCover` : « ni réponse ni réaction — seulement regarder ») : la
 * visionneuse n'offre ni réaction, ni réponse, ni transfert, ni Imager, et garde « Ajouter au Kernel » au ⋯ quand
 * [keepRequest] rend l'adresse en clair de la page (#24445). `null` — le verbe n'existe pas.
 */
public class WatchOnlyViewerActions(
    private val keepRequest: (page: Int) -> KernelKeepRequest?,
) : ImageViewerActions {
    override fun offer(page: Int): AudioFullscreenOffer = AudioFullscreenOffer.None
    override fun quickReactions(): List<String> = emptyList()
    override fun ownReactions(page: Int): Set<String> = emptySet()
    override fun react(page: Int, emoji: String): Unit = Unit
    override fun reply(page: Int): Unit = Unit
    override fun forward(page: Int): Unit = Unit
    override fun imager(page: Int): Unit = Unit
    override fun kernelKeepRequest(page: Int): KernelKeepRequest? = keepRequest(page)
}
