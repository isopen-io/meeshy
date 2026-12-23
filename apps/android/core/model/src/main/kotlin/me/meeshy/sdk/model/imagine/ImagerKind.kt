package me.meeshy.sdk.model.imagine

/** Ce que la carte montre. Un message n'a pas de type. */
enum class CardKind(val id: String) {
    POST("post"),
    REEL("reel"),
    STORY("story"),
    MOOD("mood"),
    COMMENT("comment"),
}

/** Ce que la pastille du type peint. */
enum class CardKindBadge(val id: String) {
    NONE("none"),
    LABEL("label"),
    ICON("icon"),
    FULL("full"),
    ;

    companion object {
        val DEFAULT: CardKindBadge = NONE

        fun of(id: String?): CardKindBadge? = entries.firstOrNull { it.id == id }
    }
}

data class CardPaintedKind(val kind: CardKind, val icon: Boolean, val label: Boolean)

/** **Le type du contenu** (#25964). Loi pure à trois miroirs, vecteurs `packages/shared/fixtures/imager/kind.vectors.json`. */
object ImagerKind {

    /** Le support en tête se nomme ; sans lui, une carte de commentaire dit « Commentaire ». */
    fun of(support: String?, supportPainted: Boolean, comment: Boolean): CardKind? {
        val kind = support?.let(::ofSupport)
        return if (kind != null && supportPainted) kind else if (comment) CardKind.COMMENT else kind
    }

    fun painted(kind: CardKind?, badge: CardKindBadge): CardPaintedKind? =
        if (kind == null || badge == CardKindBadge.NONE) null
        else CardPaintedKind(kind, icon = badge != CardKindBadge.LABEL, label = badge != CardKindBadge.ICON)

    private fun ofSupport(support: String): CardKind = when (support.uppercase()) {
        "REEL" -> CardKind.REEL
        "STORY" -> CardKind.STORY
        "STATUS" -> CardKind.MOOD
        else -> CardKind.POST
    }
}
