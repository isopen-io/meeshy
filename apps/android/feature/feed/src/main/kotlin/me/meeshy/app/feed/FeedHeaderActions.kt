package me.meeshy.app.feed

/** A trailing action rendered in the Feed's [CollapsibleHeader]. */
enum class FeedHeaderAction { REELS, MAP, FRIENDS }

/**
 * Composition pure du bandeau d'actions de l'en-tête Feed — source de vérité unique
 * de « quelle action, dans quel ordre », verrouillée par [FeedHeaderActionsTest] comme
 * [PostActionMenu.actions] verrouille le menu d'options d'un post. Les Réels, la CARTE
 * des publications (l'ancienne « À proximité », même destination) puis les Amis (#21316).
 */
internal fun feedHeaderActions(): List<FeedHeaderAction> = listOf(
    FeedHeaderAction.REELS,
    FeedHeaderAction.MAP,
    FeedHeaderAction.FRIENDS,
)
