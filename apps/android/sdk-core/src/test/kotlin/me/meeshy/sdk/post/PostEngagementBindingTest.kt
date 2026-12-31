package me.meeshy.sdk.post

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.model.SocketCommentAddedData
import me.meeshy.sdk.model.SocketCommentDeletedData
import me.meeshy.sdk.model.SocketPostBookmarkedData
import me.meeshy.sdk.model.SocketPostDeletedData
import me.meeshy.sdk.model.SocketPostLikedData
import me.meeshy.sdk.model.SocketPostTranslationUpdatedData
import me.meeshy.sdk.model.SocketPostUnlikedData
import me.meeshy.sdk.model.SocketPostUpdatedData
import me.meeshy.sdk.model.net.PublicationReads
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #18931 — a like, a comment or a deletion received live reaches every cached copy of the post: the feed and the grid of
 * its author's profile. They only reached the feed's in-memory overlay: the grid opened after a like showed the old
 * count, and a post deleted elsewhere stayed in it.
 */
@RunWith(RobolectricTestRunner::class)
class PostEngagementBindingTest {

    private val db: MeeshyDatabase = Room.inMemoryDatabaseBuilder(
        ApplicationProvider.getApplicationContext(),
        MeeshyDatabase::class.java,
    ).allowMainThreadQueries().build()

    private val liked = MutableSharedFlow<SocketPostLikedData>(extraBufferCapacity = 8)
    private val unliked = MutableSharedFlow<SocketPostUnlikedData>(extraBufferCapacity = 8)
    private val commentAdded = MutableSharedFlow<SocketCommentAddedData>(extraBufferCapacity = 8)
    private val commentDeleted = MutableSharedFlow<SocketCommentDeletedData>(extraBufferCapacity = 8)
    private val deleted = MutableSharedFlow<SocketPostDeletedData>(extraBufferCapacity = 8)
    private val bookmarked = MutableSharedFlow<SocketPostBookmarkedData>(extraBufferCapacity = 8)
    private val updated = MutableSharedFlow<SocketPostUpdatedData>(extraBufferCapacity = 8)
    private val translated = MutableSharedFlow<SocketPostTranslationUpdatedData>(extraBufferCapacity = 8)

    private val socket = mockk<SocialSocketManager> {
        every { postLiked } returns liked
        every { postUnliked } returns unliked
        every { commentAdded } returns this@PostEngagementBindingTest.commentAdded
        every { commentDeleted } returns this@PostEngagementBindingTest.commentDeleted
        every { postDeleted } returns deleted
        every { postBookmarked } returns bookmarked
        every { postUpdated } returns updated
        every { postTranslationUpdated } returns translated
        every { mediaCaptionTranslationUpdated } returns MutableSharedFlow()
        every { postReactionAdded } returns MutableSharedFlow()
        every { postReactionRemoved } returns MutableSharedFlow()
    }
    private val api: PostApi = mockk(relaxed = true)
    private val posts = PostRepository(api, mockk(relaxed = true), reads = PublicationReads({ "span" }, { "me" }, { 0L }))
    private val userPosts = UserPostsCacheRepository(db.profileStatsCacheDao())
    private val session = mockk<SessionRepository> {
        every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
    }
    private val binding = PostEngagementBinding(socket, posts, userPosts, session, Dispatchers.Default)

    private val post = ApiPost(id = "p1", content = "salut", likeCount = 3, commentCount = 1, isLikedByMe = false)
    private val other = ApiPost(id = "p9", content = "autre", likeCount = 8)

    @After
    fun tearDown() {
        binding.detach()
        db.close()
    }

    private suspend fun seeded() {
        coEvery { api.getFeed(null, any()) } returns
            ApiResponse(success = true, data = listOf(post, other), pagination = Pagination(nextCursor = null, hasMore = false))
        posts.refresh()
        userPosts.persist("author", UserPostsSnapshot(posts = listOf(post)), ticket = null)
        userPosts.persist("someone", UserPostsSnapshot(posts = listOf(other)), ticket = null)
        userPosts.persistBookmarks(UserPostsSnapshot(posts = listOf(post, other), nextCursor = "c1"), ticket = null)
        binding.attach()
        waitForSubscribers()
    }

    private suspend fun waitForSubscribers() = eventually {
        listOf(liked, unliked, commentAdded, commentDeleted, deleted, bookmarked, updated, translated).all { it.subscriptionCount.value > 0 }
    }

    private suspend fun eventually(condition: suspend () -> Boolean) = withContext(Dispatchers.Default) {
        withTimeout(5_000) { while (!condition()) delay(10) }
    }

    private suspend fun saved(): List<ApiPost> = userPosts.cachedBookmarks().valueOrNull?.posts.orEmpty()

    private suspend fun grid(userId: String): List<ApiPost> = userPosts.cached(userId).valueOrNull?.posts.orEmpty()

    @Test
    fun `a like received live reaches the feed and the profile grid, its heart left alone`() = runTest {
        seeded()

        liked.emit(SocketPostLikedData(postId = "p1", userId = "u-peer", likesCount = 7))

        eventually { grid("author").single().likeCount == 7 && posts.cachedPost("p1")?.likeCount == 7 }
        assertThat(posts.cachedPost("p1")!!.isLikedByMe).isFalse()
        assertThat(grid("author").single().isLikedByMe).isFalse()
        assertThat(grid("someone").single()).isEqualTo(other)
    }

    @Test
    fun `my own like received live lights the heart in every copy, and my unlike turns it off`() = runTest {
        seeded()

        liked.emit(SocketPostLikedData(postId = "p1", userId = "me", likesCount = 4))
        eventually { grid("author").single().isLikedByMe == true && posts.cachedPost("p1")?.isLikedByMe == true }

        unliked.emit(SocketPostUnlikedData(postId = "p1", userId = "me", likesCount = 3))
        eventually { grid("author").single().isLikedByMe == false && posts.cachedPost("p1")?.isLikedByMe == false }
        assertThat(grid("author").single().likeCount).isEqualTo(3)
    }

    @Test
    fun `a comment added or deleted live takes the served comment count everywhere`() = runTest {
        seeded()

        commentAdded.emit(SocketCommentAddedData(postId = "p1", comment = ApiPostComment(id = "k1"), commentCount = 5))
        eventually { grid("author").single().commentCount == 5 && posts.cachedPost("p1")?.commentCount == 5 }

        commentDeleted.emit(SocketCommentDeletedData(postId = "p1", commentId = "k1", commentCount = 4))
        eventually { grid("author").single().commentCount == 4 && posts.cachedPost("p1")?.commentCount == 4 }
    }

    @Test
    fun `an edit received with no screen open makes the next opening of the detail read it again (#26655)`() = runTest {
        coEvery { api.getPost("p1") } returns ApiResponse(success = true, data = post)
        seeded()
        posts.getPost("p1")

        translated.emit(SocketPostTranslationUpdatedData(postId = "p1", language = "es", translation = ApiPostTranslationEntry(text = "hola")))
        eventually { posts.lastRead("p1")?.translations?.get("es")?.text == "hola" }
        assertThat(posts.isFreshlyRead("p1")).isTrue()

        updated.emit(SocketPostUpdatedData(post = post.copy(content = "corrigé")))
        eventually { !posts.isFreshlyRead("p1") }
    }

    @Test
    fun `a post deleted elsewhere leaves the feed and the profile grid`() = runTest {
        seeded()

        deleted.emit(SocketPostDeletedData(postId = "p1"))

        eventually { grid("author").isEmpty() && posts.cachedPost("p1") == null }
        assertThat(posts.cachedPost("p9")).isNotNull()
        assertThat(grid("someone").single()).isEqualTo(other)
    }

    @Test
    fun `the saved posts cache takes the live counts like every other copy`() = runTest {
        seeded()

        liked.emit(SocketPostLikedData(postId = "p1", userId = "me", likesCount = 9))
        commentAdded.emit(SocketCommentAddedData(postId = "p1", comment = ApiPostComment(id = "k1"), commentCount = 6))

        eventually { saved().first { it.id == "p1" }.let { it.likeCount == 9 && it.isLikedByMe == true && it.commentCount == 6 } }
        assertThat(saved().first { it.id == "p9" }).isEqualTo(other)
    }

    @Test
    fun `a post deleted elsewhere leaves the saved posts cache, the cursor kept`() = runTest {
        seeded()

        deleted.emit(SocketPostDeletedData(postId = "p1"))

        eventually { saved().map { it.id } == listOf("p9") }
        assertThat(userPosts.cachedBookmarks().valueOrNull!!.nextCursor).isEqualTo("c1")
    }

    @Test
    fun `a post unsaved on another device leaves the saved posts cache but stays in the feed with its heart off`() = runTest {
        seeded()

        bookmarked.emit(SocketPostBookmarkedData(postId = "p1", bookmarked = false, bookmarkCount = 0))

        eventually { saved().map { it.id } == listOf("p9") && posts.cachedPost("p1")?.isBookmarkedByMe == false }
        assertThat(grid("author").single().isBookmarkedByMe).isFalse()
    }

    @Test
    fun `a post saved live takes the served bookmark count in every copy`() = runTest {
        seeded()

        bookmarked.emit(SocketPostBookmarkedData(postId = "p1", bookmarked = true, bookmarkCount = 4))

        eventually { grid("author").single().let { it.isBookmarkedByMe == true && it.bookmarkCount == 4 } && posts.cachedPost("p1")?.isBookmarkedByMe == true }
        assertThat(saved().map { it.id }).containsExactly("p1", "p9")
    }

    @Test
    fun `a post saved elsewhere that the saved copy lacks makes the next open revalidate it`() = runTest {
        seeded()
        assertThat(userPosts.cachedBookmarks()).isInstanceOf(CacheResult.Fresh::class.java)

        bookmarked.emit(SocketPostBookmarkedData(postId = "p5", bookmarked = true, bookmarkCount = 1))

        eventually { userPosts.cachedBookmarks() is CacheResult.Stale }
        assertThat(saved().map { it.id }).containsExactly("p1", "p9").inOrder()
    }

    @Test
    fun `a post saved again that the saved copy already holds keeps the copy fresh`() = runTest {
        seeded()

        bookmarked.emit(SocketPostBookmarkedData(postId = "p1", bookmarked = true, bookmarkCount = 4))

        eventually { saved().first { it.id == "p1" }.bookmarkCount == 4 }
        assertThat(userPosts.cachedBookmarks()).isInstanceOf(CacheResult.Fresh::class.java)
    }
}
