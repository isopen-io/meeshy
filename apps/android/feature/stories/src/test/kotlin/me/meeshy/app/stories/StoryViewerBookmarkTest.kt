package me.meeshy.app.stories

import androidx.lifecycle.SavedStateHandle
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PrivacyPreferences
import me.meeshy.sdk.model.SocketPostBookmarkedData
import me.meeshy.sdk.model.story.StoryBookmarkState
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.privacy.InMemoryPrivacyPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * **Le lecteur de stories propose le marque-page, comme le fil et les réels** (#22636). L'état servi
 * (`isBookmarkedByMe`, `bookmarkCount`) s'affiche dès l'ouverture ; le geste bascule l'état et le compte à l'instant, et
 * part par la file durable (`BOOKMARK_POST` / `UNBOOKMARK_POST`) — hors ligne, il attend le réseau sans rien perdre.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryViewerBookmarkTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val now = Instant.parse("2026-12-18T12:00:00Z")
    private val stories: StoryRepository = mockk(relaxed = true)
    private val posts: PostRepository = mockk(relaxed = true)
    private val bookmarkedEvents = MutableSharedFlow<SocketPostBookmarkedData>(extraBufferCapacity = 4)
    private val socket: SocialSocketManager = mockk(relaxed = true) {
        every { postBookmarked } returns bookmarkedEvents
    }
    private val session: SessionRepository = mockk(relaxed = true) {
        every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
        every { currentUserId } returns "me"
    }

    private fun story(id: String, hoursAgo: Long, bookmarked: Boolean? = null, bookmarks: Int? = null) = ApiPost(
        id = id,
        type = "STORY",
        content = id,
        createdAt = now.minusSeconds(hoursAgo * 3_600).toString(),
        author = ApiAuthor(id = "bea", username = "bea"),
        isBookmarkedByMe = bookmarked,
        bookmarkCount = bookmarks,
    )

    private fun viewer(): StoryViewerViewModel = StoryViewerViewModel(
        stories,
        posts,
        session,
        socket,
        MeeshyConfig(),
        mockk(relaxed = true),
        object : CacheClock { override fun nowMillis(): Long = now.toEpochMilli() },
        InMemoryPrivacyPreferencesStore(PrivacyPreferences()),
        SavedStateHandle(mapOf(StoryViewerViewModel.USER_ID_ARG to "bea")),
    )

    @Test
    fun `the served bookmark and its count show the moment the story opens`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, bookmarked = true, bookmarks = 3))

        val vm = viewer()

        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = true, count = 3))
    }

    @Test
    fun `a payload silent on bookmarks shows an unmarked story with no count`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2))

        assertThat(viewer().bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 0))
    }

    @Test
    fun `bookmarking flips the mark and the count at once and queues it durably`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, bookmarked = false, bookmarks = 3))
        val vm = viewer()

        vm.toggleBookmark()

        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = true, count = 4))
        coVerify(exactly = 1) { posts.setBookmarked("s1", true) }
        coVerify(exactly = 0) { posts.bookmark(any()) }
    }

    @Test
    fun `a second tap takes the bookmark back and queues the removal`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, bookmarked = false, bookmarks = 3))
        val vm = viewer()

        vm.toggleBookmark()
        vm.toggleBookmark()

        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 3))
        coVerify(exactly = 1) { posts.setBookmarked("s1", false) }
        coVerify(exactly = 0) { posts.removeBookmark(any()) }
    }

    @Test
    fun `removing a served bookmark never shows a negative count`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, bookmarked = true, bookmarks = 0))
        val vm = viewer()

        vm.toggleBookmark()

        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 0))
    }

    @Test
    fun `a queue that throws keeps the gesture on screen`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, bookmarked = false, bookmarks = 1))
        coEvery { posts.setBookmarked(any(), any()) } throws IllegalStateException("disk")
        val vm = viewer()

        vm.toggleBookmark()

        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = true, count = 2))
    }

    @Test
    fun `the gateway's personal echo sets the absolute state of the story it names`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, bookmarked = false, bookmarks = 3))
        val vm = viewer()
        vm.toggleBookmark()

        bookmarkedEvents.emit(SocketPostBookmarkedData(postId = "s1", bookmarked = true, bookmarkCount = 9))

        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = true, count = 9))
    }

    @Test
    fun `an echo for another post leaves the story on screen alone`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, bookmarked = false, bookmarks = 3))
        val vm = viewer()

        bookmarkedEvents.emit(SocketPostBookmarkedData(postId = "other", bookmarked = true, bookmarkCount = 9))

        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 3))
    }

    @Test
    fun `the gesture stays with its story when the reader moves on`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(
            story("s1", 3, bookmarked = false, bookmarks = 0),
            story("s2", 2, bookmarked = false, bookmarks = 5),
        )
        val vm = viewer()
        vm.toggleBookmark()

        vm.advance()

        assertThat(vm.state.value.current?.id).isEqualTo("s2")
        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 5))
        vm.back()
        assertThat(vm.bookmark.value).isEqualTo(StoryBookmarkState(isBookmarked = true, count = 1))
    }
}
