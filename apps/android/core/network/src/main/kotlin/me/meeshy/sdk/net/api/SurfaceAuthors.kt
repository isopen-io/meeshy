package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.net.ClientCapability
import me.meeshy.sdk.net.MeeshyApi

/**
 * Ce que l'application sait des auteurs d'une page. [completed] apprend ceux qui sont servis entiers et complète ceux qui sont
 * réduits ; `null` quand l'un d'eux ne se complète pas : la page se relit alors entière.
 */
interface SurfaceAuthors {
    /** Des personnes sont déjà connues : une page réduite se complète le plus souvent sans rien demander. */
    suspend fun announces(): Boolean

    suspend fun completed(posts: List<ApiPost>): List<ApiPost>?

    suspend fun completedComments(comments: List<ApiPostComment>): List<ApiPostComment>?
}

/**
 * Lit une page sur [reduced] quand l'application connaît des personnes, sur [whole] sinon, et ne la rend que complète
 * (#23294, #26655). Tout ce qui vient après, cache disque compris, ne voit jamais un auteur sans nom.
 */
internal class AuthorCompletingReads<Api>(
    private val whole: Api,
    private val reduced: Api,
    private val authors: SurfaceAuthors,
) {
    suspend fun posts(read: suspend Api.() -> ApiResponse<List<ApiPost>>): ApiResponse<List<ApiPost>> =
        page(read, authors::completed)

    suspend fun comments(read: suspend Api.() -> ApiResponse<List<ApiPostComment>>): ApiResponse<List<ApiPostComment>> =
        page(read, authors::completedComments)

    private suspend fun <Row> page(
        read: suspend Api.() -> ApiResponse<List<Row>>,
        complete: suspend (List<Row>) -> List<Row>?,
    ): ApiResponse<List<Row>> {
        val served = (if (authors.announces()) reduced else whole).read()
        val rows = served.data ?: return served
        complete(rows)?.let { return served.copy(data = it) }
        val again = whole.read()
        return again.copy(data = again.data?.let { complete(it) ?: it })
    }
}

/**
 * [PostApi] dont les listes de son cercle (fil, statuts d'amis, profil, communauté, favoris) et les commentaires se lisent sans
 * répéter pseudo, nom et avatar. Les listes de DÉCOUVERTE (réels, statuts et lieux publics, hashtags, recherche) restent
 * servies entières : leurs auteurs sont nouveaux à chaque page, et les demander à part coûterait une requête par page.
 */
internal class AuthorCompletingPostApi(
    private val whole: PostApi,
    reduced: PostApi,
    authors: SurfaceAuthors,
) : PostApi by whole {
    private val reads = AuthorCompletingReads(whole, reduced, authors)

    override suspend fun getFeed(cursor: String?, limit: Int?) = reads.posts { getFeed(cursor, limit) }

    override suspend fun getStatuses(cursor: String?, limit: Int?) = reads.posts { getStatuses(cursor, limit) }

    override suspend fun getBookmarks(cursor: String?, limit: Int?) = reads.posts { getBookmarks(cursor, limit) }

    override suspend fun getUserPosts(userId: String, cursor: String?, limit: Int?) = reads.posts { getUserPosts(userId, cursor, limit) }

    override suspend fun getCommunityFeed(scope: String, communityId: String, cursor: String?, limit: Int?) =
        reads.posts { getCommunityFeed(scope, communityId, cursor, limit) }

    override suspend fun getCommunityPosts(communityId: String, cursor: String?, limit: Int?) =
        reads.posts { getCommunityPosts(communityId, cursor, limit) }

    override suspend fun getComments(postId: String, cursor: String?, limit: Int?, replies: Int?) =
        reads.comments { getComments(postId, cursor, limit, replies) }

    override suspend fun getCommentReplies(postId: String, commentId: String, cursor: String?, limit: Int?) =
        reads.comments { getCommentReplies(postId, commentId, cursor, limit) }

    companion object {
        fun over(api: MeeshyApi, authors: SurfaceAuthors): PostApi =
            AuthorCompletingPostApi(api.posts, api.announcing(PostApi::class.java, *PEOPLE_REDUCED), authors)
    }
}

/** [StoryApi], même règle : les stories du cercle, les siennes, et leurs commentaires. */
internal class AuthorCompletingStoryApi(
    private val whole: StoryApi,
    reduced: StoryApi,
    authors: SurfaceAuthors,
) : StoryApi by whole {
    private val reads = AuthorCompletingReads(whole, reduced, authors)

    override suspend fun list(cursor: String?, limit: Int?, updatedSince: String?) = reads.posts { list(cursor, limit, updatedSince) }

    override suspend fun listMine(cursor: String?, limit: Int?) = reads.posts { listMine(cursor, limit) }

    override suspend fun comments(storyId: String, cursor: String?, limit: Int?) = reads.comments { comments(storyId, cursor, limit) }

    override suspend fun commentReplies(storyId: String, commentId: String, cursor: String?, limit: Int?) =
        reads.comments { commentReplies(storyId, commentId, cursor, limit) }

    companion object {
        fun over(api: MeeshyApi, authors: SurfaceAuthors): StoryApi =
            AuthorCompletingStoryApi(api.stories, api.announcing(StoryApi::class.java, *PEOPLE_REDUCED), authors)
    }
}

private val PEOPLE_REDUCED = arrayOf(ClientCapability.IDENTITY_REF_FEED, ClientCapability.IDENTITY_REF_COMMENTS)
