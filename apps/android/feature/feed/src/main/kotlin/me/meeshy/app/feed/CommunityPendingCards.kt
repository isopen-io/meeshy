package me.meeshy.app.feed

/**
 * Les envois en attente que montre l'onglet Publications d'une communauté (#21891, miroir d'iOS
 * `CommunityPostsViewModel.followPending`, #21510) : ceux que la file tient pour CETTE communauté, dans l'ordre de la
 * file (le plus récent en tête), moins ceux dont l'écho `post:created` est déjà arrivé. La file en est la seule source :
 * l'onglet ne les écrit jamais à son cache.
 */
internal object CommunityPendingCards {

    fun of(cards: List<PendingFeedCard>?, communityId: String, settled: Set<String>): List<PendingFeedCard> {
        if (cards.isNullOrEmpty() || communityId.isBlank()) return emptyList()
        return cards.filter { it.publication.communityId == communityId && it.post.id !in settled }
    }
}
