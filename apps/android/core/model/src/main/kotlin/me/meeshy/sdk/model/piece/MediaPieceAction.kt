package me.meeshy.sdk.model.piece

/**
 * **Ce qu'on peut faire d'UN média** (#25206, miroir de `MediaPieceAction`, iOS) — une seule liste, lue par le plein écran
 * (photo, vidéo, vocal, média d'un post), par le menu d'une pièce de la bulle, par le menu du message et par la carte d'un
 * post. L'ordre des valeurs EST l'ordre de la liste. Le nom et l'icône de chacune vivent une fois, dans `:sdk-ui`.
 *
 * [SHARE] sort de Meeshy. La feuille qu'ouvre [FORWARD] le porte ; il ne se montre à l'écran que là où aucune feuille
 * d'envoi ne s'ouvre.
 */
public enum class MediaPieceAction { REACT, REPLY, FORWARD, IMAGER, SAVE, KEEP_IN_KERNEL, POST_IT, SHARE }

/** Les verdicts d'une surface sur UN média : loi de sortie, porteur connu, effet branché. Fermés par défaut. */
public data class MediaPieceOffers(
    val react: Boolean = false,
    val reply: Boolean = false,
    val forward: Boolean = false,
    val imager: Boolean = false,
    val save: Boolean = false,
    /** Le Kernel est là pour garder et l'hôte a de quoi garder : une adresse en clair, ou le lien d'une publication (#26059). */
    val keepInKernel: Boolean = false,
    val postIt: Boolean = false,
    val share: Boolean = false,
) {
    public fun offers(action: MediaPieceAction): Boolean = when (action) {
        MediaPieceAction.REACT -> react
        MediaPieceAction.REPLY -> reply
        MediaPieceAction.FORWARD -> forward
        MediaPieceAction.IMAGER -> imager
        MediaPieceAction.SAVE -> save
        MediaPieceAction.KEEP_IN_KERNEL -> keepInKernel
        MediaPieceAction.POST_IT -> postIt
        MediaPieceAction.SHARE -> share
    }
}

/**
 * **La loi des actions d'un média** : chaque surface résout ses verdicts, la loi les ordonne et retire tout d'une pièce
 * protégée. Une action fermée est absente, jamais grisée.
 */
public object MediaPieceActionLaw {

    /** Le rail d'un plein écran et le menu d'une pièce : on parle du média, puis ce qui l'emporte. */
    public fun actions(offers: MediaPieceOffers, isProtected: Boolean = false): List<MediaPieceAction> =
        offered(MediaPieceAction.entries - MediaPieceAction.SHARE, offers, isProtected)

    /** Le menu ⋯ (`overflowMenu`, iOS) : ce qui emporte le média ; « Partager » s'il n'est pas dans la feuille d'envoi. */
    public fun overflow(offers: MediaPieceOffers, isProtected: Boolean = false): List<MediaPieceAction> =
        offered(OVERFLOW, offers.copy(share = offers.share && !offers.forward), isProtected)

    private fun offered(order: List<MediaPieceAction>, offers: MediaPieceOffers, isProtected: Boolean): List<MediaPieceAction> =
        if (isProtected) emptyList() else order.filter(offers::offers)

    private val OVERFLOW: List<MediaPieceAction> = listOf(
        MediaPieceAction.SAVE,
        MediaPieceAction.KEEP_IN_KERNEL,
        MediaPieceAction.IMAGER,
        MediaPieceAction.FORWARD,
        MediaPieceAction.SHARE,
    )
}
