package me.meeshy.sdk.model.fullscreen

/** Une action du plein écran d'une image : la colonne de droite et le menu ⋯ (iOS `ConversationMediaGalleryView`). */
public enum class MediaGalleryAction { REACT, REPLY, SAVE, KEEP_IN_KERNEL, FORWARD, IMAGER, SHARE }

/**
 * **L'ordre des actions du plein écran image, celui d'iOS** (#21926). Ce que chaque action a le droit d'être est jugé
 * ailleurs, une fois : par la loi de la pièce ([AudioFullscreenOffer.of], la même que celle du vocal — protégée, chiffrée,
 * sans porteur ⇒ rien) et par la loi de sortie de la page (`canSave`, `canShare`). Ici ne vit que la place de chacune.
 *
 * - La colonne (`cadreActionColumn` + `GalleryRailExitActions`) : Réagir, Répondre, Enregistrer, Transférer, Imager.
 * - Le menu ⋯ (`overflowMenu`) : Enregistrer, Ajouter au Kernel (`KernelKeepMenuEntry`, #24445), Imager, Transférer,
 *   Partager. « Ajouter au Kernel » n'est jamais sur la colonne ; `canKeep` dit que l'hôte a l'adresse en clair de la page
 *   et que le Kernel est là pour garder.
 *
 * « Créer avec ce média » n'a pas de route depuis le plein écran image : l'offre `compose` n'y pose rien.
 */
public object MediaGalleryActions {

    public fun rail(offer: AudioFullscreenOffer, canSave: Boolean): List<MediaGalleryAction> = listOfNotNull(
        MediaGalleryAction.REACT.takeIf { offer.react },
        MediaGalleryAction.REPLY.takeIf { offer.reply },
        MediaGalleryAction.SAVE.takeIf { canSave },
        MediaGalleryAction.FORWARD.takeIf { offer.forward },
        MediaGalleryAction.IMAGER.takeIf { offer.imager },
    )

    public fun menu(
        offer: AudioFullscreenOffer,
        canSave: Boolean,
        canShare: Boolean,
        canKeep: Boolean = false,
    ): List<MediaGalleryAction> = listOfNotNull(
        MediaGalleryAction.SAVE.takeIf { canSave },
        MediaGalleryAction.KEEP_IN_KERNEL.takeIf { canKeep },
        MediaGalleryAction.IMAGER.takeIf { offer.imager },
        MediaGalleryAction.FORWARD.takeIf { offer.forward },
        MediaGalleryAction.SHARE.takeIf { canShare },
    )
}
