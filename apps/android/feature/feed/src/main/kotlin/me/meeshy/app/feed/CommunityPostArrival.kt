package me.meeshy.app.feed

import me.meeshy.sdk.model.SocketPostCreatedData

/**
 * `post:created` dans l'onglet Publications d'une communauté (#20750), miroir d'iOS
 * `CommunityPostsViewModel.admitArrival` (#20683). L'onglet ne sert que les POST et REEL publics ou
 * réservés à la communauté (`communityFeed.ts`) : rien d'autre n'y entre. La carte posée sous le
 * `clientMutationId` de l'auteur est remplacée sur place (son cœur et son signet gardés), un rejeu ne
 * double rien, et toute autre arrivée entre en tête.
 */
internal object CommunityPostArrival {

    private val SERVED_TYPES = setOf("POST", "REEL")
    private val SERVED_AUDIENCES = setOf("PUBLIC", "COMMUNITY")

    fun admit(list: PostPageListState, communityId: String?, payload: SocketPostCreatedData): PostPageListState {
        val post = payload.post
        val kind = (post.type ?: "POST").uppercase()
        val audience = post.visibility.orEmpty().uppercase()
        val belongs = communityId != null && post.communityId == communityId
        if (!belongs || kind !in SERVED_TYPES || audience !in SERVED_AUDIENCES) return list
        if (list.posts.any { it.id == post.id }) return list
        val cmid = payload.clientMutationId
        val placeholder = cmid?.let { id -> list.posts.indexOfFirst { it.id == id } } ?: -1
        if (placeholder < 0) return list.copy(posts = listOf(post) + list.posts)
        val local = list.posts[placeholder]
        val reconciled = post.copy(isLikedByMe = local.isLikedByMe, isBookmarkedByMe = local.isBookmarkedByMe)
        return list.copy(posts = list.posts.mapIndexed { index, held -> if (index == placeholder) reconciled else held })
    }

    /**
     * Le `clientMutationId` qu'un écho de CETTE communauté règle (#21891) : sa carte en attente quitte l'onglet, que la
     * publication servie y entre ou y soit déjà.
     */
    fun settledSend(communityId: String?, payload: SocketPostCreatedData): String? =
        payload.clientMutationId?.takeIf { it.isNotBlank() && communityId != null && payload.post.communityId == communityId }
}
