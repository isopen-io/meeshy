package me.meeshy.app.stories

import androidx.lifecycle.SavedStateHandle
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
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
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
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
 * **Une story ouverte depuis n'importe où arrive avec ses j'aime et MON j'aime** (#22630, retour du porteur : « quand
 * j'ouvre une story reçue, je n'ai pas le nombre de j'aime de la story et mes j'aime ne sont pas reconnus »). La carte
 * reçue en conversation ouvre le lecteur principal sur la story nommée (`story/{auteur}?storyId=`) : il se montre tout de
 * suite depuis le plateau en cache, MON j'aime y compris, puis la relecture de la story par son id complète ce que le
 * cache ignorait — sans spinner, et sans jamais déplacer le lecteur hors de la story touchée.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryViewerServedEngagementTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val now = Instant.parse("2026-12-07T12:00:00Z")
    private val stories: StoryRepository = mockk(relaxed = true)
    private val posts: PostRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true) {
        every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
        every { currentUserId } returns "me"
    }

    private fun story(
        id: String,
        hoursAgo: Long,
        reactions: Map<String, Int>? = null,
        mine: List<String>? = null,
    ) = ApiPost(
        id = id,
        type = "STORY",
        content = id,
        createdAt = now.minusSeconds(hoursAgo * 3_600).toString(),
        author = ApiAuthor(id = "bea", username = "bea"),
        reactionSummary = reactions,
        currentUserReactions = mine,
    )

    private fun viewer(storyId: String?): StoryViewerViewModel = StoryViewerViewModel(
        stories,
        posts,
        session,
        mockk<SocialSocketManager>(relaxed = true),
        MeeshyConfig(),
        mockk(relaxed = true),
        object : CacheClock { override fun nowMillis(): Long = now.toEpochMilli() },
        InMemoryPrivacyPreferencesStore(PrivacyPreferences()),
        SavedStateHandle(
            listOfNotNull(
                StoryViewerViewModel.USER_ID_ARG to "bea",
                storyId?.let { StoryViewerViewModel.STORY_ID_ARG to it },
            ).toMap(),
        ),
    )

    @Test
    fun `my like served with the tray is recognised the moment the story opens`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, reactions = mapOf("❤️" to 5), mine = listOf("❤️")))

        val vm = viewer(storyId = null)

        assertThat(vm.state.value.reactionCount).isEqualTo(5)
        assertThat(vm.state.value.myReactions).containsExactly("❤️")
    }

    @Test
    fun `a story opened from a received card shows the server's like count and my like, at its own index`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(
            story("s1", 5),
            story("s2", 4, reactions = mapOf("❤️" to 2)),
            story("s3", 3),
        )
        coEvery { posts.revalidatedPost("s2") } returns NetworkResult.Success(story("s2", 4, reactions = mapOf("❤️" to 3, "😂" to 1), mine = listOf("❤️")))

        val vm = viewer(storyId = "s2")

        assertThat(vm.state.value.current?.id).isEqualTo("s2")
        assertThat(vm.state.value.index).isEqualTo(1)
        assertThat(vm.state.value.reactionCount).isEqualTo(4)
        assertThat(vm.state.value.myReactions).containsExactly("❤️")
        assertThat(vm.state.value.isLoading).isFalse()
    }

    @Test
    fun `a story opened from its author's ring is re-read by its id like a named one (#22635)`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, reactions = mapOf("❤️" to 1)))
        coEvery { posts.revalidatedPost("s1") } returns NetworkResult.Success(story("s1", 2, reactions = mapOf("❤️" to 6), mine = listOf("❤️")))

        val vm = viewer(storyId = null)

        assertThat(vm.state.value.current?.id).isEqualTo("s1")
        assertThat(vm.state.value.reactionCount).isEqualTo(6)
        assertThat(vm.state.value.myReactions).containsExactly("❤️")
        assertThat(vm.state.value.isLoading).isFalse()
    }

    @Test
    fun `a story alone opens at index zero with the server's counts`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2))
        coEvery { posts.revalidatedPost("s1") } returns NetworkResult.Success(story("s1", 2, reactions = mapOf("❤️" to 7), mine = listOf("❤️")))

        val vm = viewer(storyId = "s1")

        assertThat(vm.state.value.index).isEqualTo(0)
        assertThat(vm.state.value.reactionCount).isEqualTo(7)
        assertThat(vm.state.value.myReactions).containsExactly("❤️")
    }

    @Test
    fun `a like given after opening survives the relecture and counts once`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, reactions = mapOf("❤️" to 3), mine = listOf("❤️")))
        coEvery { posts.revalidatedPost("s1") } returns NetworkResult.Success(story("s1", 2, reactions = mapOf("❤️" to 3), mine = listOf("❤️")))
        val vm = viewer(storyId = "s1")

        vm.react("❤️")

        assertThat(vm.state.value.reactionCount).isEqualTo(3)
        assertThat(vm.state.value.myReactions).containsExactly("❤️")
    }

    @Test
    fun `an offline relecture keeps what the tray had, with no failure`() = runTest(dispatcher) {
        coEvery { stories.cachedStories() } returns listOf(story("s1", 2, reactions = mapOf("❤️" to 2), mine = listOf("❤️")))
        coEvery { posts.revalidatedPost("s1") } returns NetworkResult.Failure(ApiError(message = "hors ligne"))

        val vm = viewer(storyId = "s1")

        assertThat(vm.state.value.reactionCount).isEqualTo(2)
        assertThat(vm.state.value.myReactions).containsExactly("❤️")
        assertThat(vm.state.value.loadFailed).isFalse()
        assertThat(vm.state.value.missingStoryId).isNull()
    }
}
