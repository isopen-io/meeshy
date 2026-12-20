package me.meeshy.sdk.model

/**
 * **L'enregistrement automatique en galerie se règle par type** (décision porteur 2026-12-20, #25142) : photos et
 * vidéos ont chacune leur interrupteur, tous deux coupés par défaut.
 */
public data class GalleryAutoSaveSettings(
    val photos: Boolean = false,
    val videos: Boolean = false,
) {
    public fun allows(kind: MediaKind): Boolean = when (kind) {
        MediaKind.IMAGE -> photos
        MediaKind.VIDEO -> videos
        MediaKind.AUDIO, MediaKind.AUDIO_TRANSLATION -> false
    }

    public fun isActive(kind: MediaKind, master: Boolean): Boolean = master && allows(kind)

    /** Ce que `privacy.saveMediaToGallery` (le même interrupteur, côté serveur) dit quand l'un des types est actif. */
    public val serverSwitch: Boolean get() = photos || videos

    public fun withKind(kind: MediaKind, enabled: Boolean): GalleryAutoSaveSettings = when (kind) {
        MediaKind.IMAGE -> copy(photos = enabled)
        MediaKind.VIDEO -> copy(videos = enabled)
        MediaKind.AUDIO, MediaKind.AUDIO_TRANSLATION -> this
    }

    public companion object {
        /** Avant tout choix par type, l'ancien interrupteur unique (`privacy.saveMediaToGallery`) vaut pour les deux. */
        public fun resolve(stored: GalleryAutoSaveSettings?, formerSwitch: Boolean): GalleryAutoSaveSettings =
            stored ?: GalleryAutoSaveSettings(photos = formerSwitch, videos = formerSwitch)
    }
}
