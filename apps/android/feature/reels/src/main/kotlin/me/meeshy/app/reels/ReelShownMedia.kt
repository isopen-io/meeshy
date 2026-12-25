package me.meeshy.app.reels

import me.meeshy.sdk.model.PublicationKernelKeep

/**
 * L'image que le carrousel de chaque réel MONTRE (#24654, `MediaSaveCoordinator.shownMediaByPost` d'iOS) : « ce média » de
 * « Ajouter au Kernel » est la page à l'écran. Pas un état observable : le menu ne le lit qu'au toucher.
 */
class ReelShownMedia {
    private val shownByReel = mutableMapOf<String, String>()

    fun note(reelId: String, mediaId: String?) {
        if (mediaId != null) shownByReel[reelId] = mediaId
    }

    /** La page notée l'emporte ; sans elle, ce que le réel montre déjà (sa vidéo). */
    fun choosing(keep: PublicationKernelKeep): PublicationKernelKeep =
        shownByReel[keep.postId]?.let(keep::showing)?.takeIf { it.shown != null } ?: keep
}
