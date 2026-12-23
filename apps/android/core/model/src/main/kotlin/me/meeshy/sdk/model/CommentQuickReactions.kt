package me.meeshy.sdk.model

/**
 * **Le glyphe d'une réaction de commentaire** (#24746) : la rangée dessine une icône du kit, jamais l'emoji. [emoji] est
 * ce qui VOYAGE (`reactionSummary`, `currentUserReactions`, corps `{ emoji }` des routes) — le contrat ne change pas, un
 * client publié lit toujours l'emoji.
 */
enum class CommentReactionGlyph(val emoji: String, val isOffered: Boolean = true) {
    HEART(STORY_COMMENT_HEART),
    LAUGH("\uD83E\uDD23"),
    THUMB_UP("\uD83D\uDC4D"),
    MEH("\uD83D\uDE10"),

    /** Plus offert (#25961, 😐 a pris sa place) : montré tant que quelqu'un l'a posé, jamais converti. */
    THUMB_DOWN("\uD83D\uDC4E", isOffered = false),
    ;

    companion object {
        /** Ce que la rangée offre, dans son ordre. */
        val offered: List<CommentReactionGlyph> = entries.filter { it.isOffered }
    }
}

/**
 * **Les quatre réactions d'une ligne de commentaire** (#24713 iOS `CommentQuickReactions.all`, #24721), dans l'ordre où
 * la rangée les dessine. Le cœur reste premier : c'est le « j'aime » que tous les anciens clients connaissent.
 */
object CommentQuickReactions {

    val ALL: List<String> = CommentReactionGlyph.offered.map { it.emoji }

    /** Le glyphe de [emoji] ; `null` hors de la rangée. Le cœur nu (sans sélecteur de variante) reste le cœur. */
    fun glyphOf(emoji: String): CommentReactionGlyph? {
        val bare = emoji.withoutVariationSelector()
        return CommentReactionGlyph.entries.firstOrNull { it.emoji.withoutVariationSelector() == bare && bare.isNotEmpty() }
    }

    private fun String.withoutVariationSelector(): String = replace("\uFE0F", "")
}
