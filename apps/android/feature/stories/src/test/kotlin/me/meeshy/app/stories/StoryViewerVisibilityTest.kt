package me.meeshy.app.stories

import androidx.lifecycle.SavedStateHandle
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import java.time.Instant
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.app.feed.publicationVisibilityMessage
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PrivacyPreferences
import me.meeshy.sdk.model.PublicationVisibilityModeration.Reason
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.PostGestureReceipt
import me.meeshy.sdk.post.PostModerationRepository
import me.meeshy.sdk.privacy.InMemoryPrivacyPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #26974 — la modération change l'audience de la story d'un autre : optimiste, puis confirmée ou remise. */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryViewerVisibilityTest {

    @Before fun setUp() { Dispatchers.setMain(UnconfinedTestDispatcher()) }
    @After fun tearDown() { Dispatchers.resetMain() }

    private val stories: StoryRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true)
    private val api: PostApi = mockk()

    private fun story(id: String, hoursAgo: Long) = ApiPost(
        id = id, type = "STORY", content = "text-$id", visibility = "PUBLIC",
        createdAt = Instant.now().minusSeconds(hoursAgo * 3600).toString(),
        author = ApiAuthor(id = "b", username = "bob"),
    )

    private fun viewer(role: String = "MODERATOR", viewerId: String = "me"): StoryViewerViewModel {
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = viewerId, username = "me", role = role))
        every { session.currentUserId } returns viewerId
        coEvery { stories.list(any(), any()) } returns NetworkResult.Success(listOf(story("b1", 3), story("b2", 2)))
        return StoryViewerViewModel(
            stories, mockk(relaxed = true), session, mockk<SocialSocketManager>(relaxed = true), MeeshyConfig(), mockk(relaxed = true),
            object : CacheClock { override fun nowMillis() = System.currentTimeMillis() },
            InMemoryPrivacyPreferencesStore(PrivacyPreferences()),
            SavedStateHandle(mapOf(StoryViewerViewModel.USER_ID_ARG to "b")),
            moderation = PostModerationRepository(api),
        )
    }

    private fun receipt(visibility: String) = ApiResponse(success = true, data = PostGestureReceipt("b1", visibility))
    private val refused = ApiResponse<PostGestureReceipt>(success = false, error = "no", code = "MODERATION_OUTRANKED")

    @Test
    fun `only the moderation may change it, and never on its own story`() = runTest {
        assertThat(viewer().mayChangeCurrentStoryVisibility()).isTrue()
        assertThat(viewer(role = "USER").mayChangeCurrentStoryVisibility()).isFalse()
        assertThat(viewer(role = "BIGBOSS", viewerId = "b").mayChangeCurrentStoryVisibility()).isFalse()
    }

    @Test
    fun `a narrower level shows before the answer, and a refusal puts the old one back and says so`() = runTest {
        val answer = CompletableDeferred<ApiResponse<PostGestureReceipt>>()
        coEvery { api.applyPostGesture("b1", any()) } coAnswers { answer.await() }
        val vm = viewer()
        val reason = Reason.Accepted("spam")

        vm.changeCurrentStoryVisibility(StoryVisibility.CLOSE, reason)
        assertThat(vm.state.value.visibility).isEqualTo("CLOSE")
        assertThat(vm.state.value.slides).hasSize(2)

        answer.complete(refused)
        assertThat(vm.state.value.visibility).isEqualTo("PUBLIC")
        assertThat(vm.toasts.first().messageRes).isEqualTo(publicationVisibilityMessage(reason, applied = false))
    }

    @Test
    fun `made private, the story leaves the viewer and the tray`() = runTest {
        coEvery { api.applyPostGesture("b1", any()) } returns receipt("PRIVATE")
        val vm = viewer(role = "BIGBOSS")

        vm.changeCurrentStoryVisibility(StoryVisibility.PRIVATE, Reason.Accepted(null))

        assertThat(vm.state.value.slides.map { it.id }).containsExactly("b2")
        coVerify(exactly = 1) { stories.removeCachedStory("b1") }
        assertThat(vm.toasts.first().messageRes).isEqualTo(publicationVisibilityMessage(Reason.Accepted(null), applied = true))
    }

    @Test
    fun `a refused private puts the story back where it was`() = runTest {
        coEvery { api.applyPostGesture("b1", any()) } returns refused
        val vm = viewer()

        vm.changeCurrentStoryVisibility(StoryVisibility.PRIVATE, Reason.Accepted("spam"))

        assertThat(vm.state.value.slides.map { it.id }).containsExactly("b1", "b2").inOrder()
        assertThat(vm.state.value.visibility).isEqualTo("PUBLIC")
        coVerify(exactly = 0) { stories.removeCachedStory(any()) }
    }
}
