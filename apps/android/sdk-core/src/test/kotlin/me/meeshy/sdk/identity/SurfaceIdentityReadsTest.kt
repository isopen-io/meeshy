package me.meeshy.sdk.identity

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.sdk.lang.DisplayedLanguages
import me.meeshy.sdk.mediahub.ConversationMediaHubRepository
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.sdk.net.api.HashtagApi
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.StoryApi
import me.meeshy.sdk.net.api.ThreadRepliesApi
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.post.FeedListingRegistry
import me.meeshy.sdk.post.PostHashtagRepository
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.status.StatusFeedMode
import me.meeshy.sdk.status.StatusRepository
import me.meeshy.sdk.story.InMemoryStoryCommentsCache
import me.meeshy.sdk.story.StoryCommentsRepository
import me.meeshy.sdk.thread.ThreadRepliesLoader
import org.junit.After
import org.junit.Test

/**
 * #26651 — CHAQUE lecture dont la passerelle sait réduire les personnes annonce sa surface, et elle seule ; celles qu'elle ne
 * réduit pas (une publication seule, la carte) n'annoncent rien. Les stories ont leur témoin jusqu'à Room
 * ([me.meeshy.sdk.story.StoryIdentityRefReadsTest]), les fils le leur ([me.meeshy.sdk.conversation.MessageIdentityRefReadsTest]).
 */
class SurfaceIdentityReadsTest {

    private val bench = ReducedIdentitiesBench(ReducedIdentitiesGateway())
    private val postApi = bench.api.service(PostApi::class.java)

    private val posts = PostRepository(postApi, mockk<OutboxRepository>(relaxed = true), identities = bench.identities)
    private val hashtags = PostHashtagRepository(postApi, mockk<HashtagApi>(), FeedListingRegistry(), identities = bench.identities)
    private val statuses = StatusRepository(postApi, identities = bench.identities)
    private val storyComments = StoryCommentsRepository(bench.api.service(StoryApi::class.java), InMemoryStoryCommentsCache(), bench.identities)
    private val media = ConversationMediaHubRepository(bench.api.service(MessageApi::class.java), bench.identities)
    private val thread = ThreadRepliesLoader(bench.api.service(ThreadRepliesApi::class.java), mockk<MessageDao>(), bench.identities)
    private val reader = DisplayedLanguages(listOf("fr"))

    @After
    fun tearDown() = bench.close()

    private suspend fun surfacesOf(reads: Map<String, suspend () -> Any?>): Map<String, List<List<String>>> =
        reads.mapValues { (_, read) ->
            val before = bench.gateway.pages.size
            read()
            bench.gateway.pages.drop(before).map { it.surfaces }
        }

    @Test
    fun `toutes les portees du fil annoncent identity-ref-feed`() = runTest {
        val asked = surfacesOf(
            mapOf(
                "accueil, rafraichi" to { posts.refresh() },
                "accueil, une page" to { posts.getFeed() },
                "reels" to { posts.getReelsPage() },
                "signets" to { posts.getBookmarks() },
                "signets, page" to { posts.getBookmarksPage() },
                "profil" to { posts.getUserPosts("u1") },
                "profil, page" to { posts.getUserPostsPage("u1") },
                "communaute" to { posts.getCommunityPosts("co1") },
                "communaute, page" to { posts.getCommunityPostsPage("co1") },
                "pres de moi" to { posts.getNearbyPage(48.0, 2.0, 5.0) },
                "hashtag" to { hashtags.posts("fete") },
                "humeurs des amis" to { statuses.list(StatusFeedMode.FRIENDS) },
                "humeurs a decouvrir" to { statuses.list(StatusFeedMode.DISCOVER) },
            ),
        )

        assertThat(asked.filterValues { it != listOf(listOf("identity-ref-feed")) }).isEmpty()
    }

    @Test
    fun `les commentaires et leurs reponses annoncent identity-ref-comments`() = runTest {
        val asked = surfacesOf(
            mapOf(
                "commentaires" to { posts.getComments("p1") },
                "commentaires, page" to { posts.commentPage("p1") },
                "reponses, page" to { posts.replyPage("p1", "c1") },
                "commentaires d'une story, page" to { storyComments.roots("s1", null, reader) },
                "reponses sous une story" to { storyComments.replies("s1", "c1", null, reader) },
            ),
        )

        assertThat(asked.filterValues { it != listOf(listOf("identity-ref-comments")) }).isEmpty()
    }

    @Test
    fun `les medias d'une conversation et les reponses a un message annoncent identity-ref-messages`() = runTest {
        val asked = surfacesOf(
            mapOf(
                "medias" to { media.page("c1", ConversationMediaKind.entries.first(), null, null, listOf("fr")) },
                "reponses a un message" to { thread.load("c1", "m1", "u1", listOf("fr")) },
            ),
        )

        assertThat(asked.filterValues { it != listOf(listOf("identity-ref-messages")) }).isEmpty()
    }

    @Test
    fun `une publication seule et la carte n'annoncent rien`() = runTest {
        val asked = surfacesOf(
            mapOf(
                "publication seule" to { posts.getPost("p1") },
                "carte" to { posts.nearbyMapPosts(48.0, 2.0, 5.0) },
            ),
        )

        assertThat(asked.filterValues { it != listOf(emptyList<String>()) }).isEmpty()
    }
}
