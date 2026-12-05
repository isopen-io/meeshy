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
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.privacy.InMemoryPrivacyPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * L'appui long fige la story et le relâchement ne la relance pas ; le tap suivant la
 * reprend SANS naviguer (iOS `StoryGestureOverlayView`). Changer d'auteur la relance.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryViewerHoldTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val now = Instant.parse("2026-10-23T12:00:00Z")
    private val repo: StoryRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true) {
        every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
        every { currentUserId } returns "me"
    }

    private fun story(id: String, author: String, hoursAgo: Long) = ApiPost(
        id = id,
        type = "STORY",
        content = id,
        createdAt = now.minusSeconds(hoursAgo * 3_600).toString(),
        author = ApiAuthor(id = author, username = "name-$author"),
    )

    private fun viewer(): StoryViewerViewModel {
        coEvery { repo.cachedStories() } returns listOf(
            story("a1", "a", 1),
            story("b1", "b", 4),
            story("b2", "b", 3),
        )
        return StoryViewerViewModel(
            repo,
            mockk(relaxed = true),
            session,
            mockk<SocialSocketManager>(relaxed = true),
            MeeshyConfig(),
            mockk(relaxed = true),
            object : CacheClock { override fun nowMillis(): Long = now.toEpochMilli() },
            InMemoryPrivacyPreferencesStore(PrivacyPreferences()),
            SavedStateHandle(mapOf(StoryViewerViewModel.USER_ID_ARG to "b")),
        )
    }

    @Test
    fun `a long press freezes the story`() = runTest(dispatcher) {
        val vm = viewer()

        vm.pauseByHold()

        assertThat(vm.state.value.isPaused).isTrue()
        assertThat(vm.state.value.current?.id).isEqualTo("b1")
    }

    @Test
    fun `a second long press on a frozen story resumes it like iOS`() = runTest(dispatcher) {
        val vm = viewer()
        vm.toggleByHold()
        assertThat(vm.state.value.isPaused).isTrue()

        vm.toggleByHold()

        assertThat(vm.state.value.isPaused).isFalse()
        assertThat(vm.state.value.current?.id).isEqualTo("b1")
    }

    @Test
    fun `after a resuming tap the next edge tap navigates again`() = runTest(dispatcher) {
        val vm = viewer()
        vm.pauseByHold()
        vm.onCanvasTap(StoryTapZone.Previous)

        vm.onCanvasTap(StoryTapZone.Next)

        assertThat(vm.state.value.isPaused).isFalse()
        assertThat(vm.state.value.current?.id).isEqualTo("b2")
    }

    @Test
    fun `the resuming touch relaunches a held story without navigating and the next edge tap navigates`() = runTest(dispatcher) {
        val vm = viewer()
        vm.pauseByHold()
        assertThat(vm.isUserPaused).isTrue()

        vm.resumeFromTouch()
        vm.onCanvasTap(StoryTapZone.Next)

        assertThat(vm.isUserPaused).isFalse()
        assertThat(vm.state.value.current?.id).isEqualTo("b2")
    }

    @Test
    fun `a tap on an edge of a frozen story resumes it without navigating`() = runTest(dispatcher) {
        val vm = viewer()
        vm.pauseByHold()

        vm.onCanvasTap(StoryTapZone.Next)

        assertThat(vm.state.value.isPaused).isFalse()
        assertThat(vm.state.value.current?.id).isEqualTo("b1")
    }

    @Test
    fun `a tap on a playing story navigates by side`() = runTest(dispatcher) {
        val vm = viewer()

        vm.onCanvasTap(StoryTapZone.Next)
        assertThat(vm.state.value.current?.id).isEqualTo("b2")

        vm.onCanvasTap(StoryTapZone.Previous)
        assertThat(vm.state.value.current?.id).isEqualTo("b1")
    }

    @Test
    fun `a single tap in the middle band neither navigates nor resumes`() = runTest(dispatcher) {
        val vm = viewer()

        vm.onCanvasTap(StoryTapZone.Center)
        assertThat(vm.state.value.current?.id).isEqualTo("b1")
        assertThat(vm.state.value.isPaused).isFalse()

        vm.pauseByHold()
        vm.onCanvasTap(StoryTapZone.Center)
        assertThat(vm.state.value.isPaused).isTrue()
    }

    @Test
    fun `a double tap in the middle band toggles the pause without navigating`() = runTest(dispatcher) {
        val vm = viewer()

        vm.onCanvasDoubleTap()
        assertThat(vm.state.value.isPaused).isTrue()
        assertThat(vm.state.value.current?.id).isEqualTo("b1")

        vm.onCanvasDoubleTap()
        assertThat(vm.state.value.isPaused).isFalse()
        assertThat(vm.state.value.current?.id).isEqualTo("b1")
    }

    @Test
    fun `seul l'appui long qui fige masque le chrome`() = runTest(dispatcher) {
        val vm = viewer()
        assertThat(vm.isHoldPaused.value).isFalse()

        vm.toggleByHold()

        assertThat(vm.state.value.isPaused).isTrue()
        assertThat(vm.isHoldPaused.value).isTrue()
    }

    @Test
    fun `le double toucher fige la lecture sans masquer le chrome`() = runTest(dispatcher) {
        val vm = viewer()

        vm.onCanvasDoubleTap()

        assertThat(vm.state.value.isPaused).isTrue()
        assertThat(vm.isUserPaused).isTrue()
        assertThat(vm.isHoldPaused.value).isFalse()
    }

    @Test
    fun `une pause du systeme fige la lecture sans masquer le chrome`() = runTest(dispatcher) {
        val vm = viewer()

        vm.pauseBySystem()

        assertThat(vm.state.value.isPaused).isTrue()
        assertThat(vm.isHoldPaused.value).isFalse()
    }

    @Test
    fun `le chrome revient des que la pause d'appui long est levee, par quelque geste que ce soit`() = runTest(dispatcher) {
        val resumes: List<(StoryViewerViewModel) -> Unit> = listOf(
            { it.toggleByHold() },
            { it.onCanvasDoubleTap() },
            { it.resumeFromTouch() },
            { it.onCanvasTap(StoryTapZone.Next) },
            { it.onSwipe(StorySwipeAction.PreviousGroup) },
        )
        resumes.forEach { resume ->
            val vm = viewer()
            vm.pauseByHold()
            assertThat(vm.isHoldPaused.value).isTrue()

            resume(vm)

            assertThat(vm.state.value.isPaused).isFalse()
            assertThat(vm.isHoldPaused.value).isFalse()
        }
    }

    @Test
    fun `un appui long sur une story figee par un double toucher la relance sans masquer le chrome`() = runTest(dispatcher) {
        val vm = viewer()
        vm.onCanvasDoubleTap()

        vm.toggleByHold()

        assertThat(vm.state.value.isPaused).isFalse()
        assertThat(vm.isHoldPaused.value).isFalse()
    }

    @Test
    fun `la pause d'appui long garde le chrome masque a travers une re-projection`() = runTest(dispatcher) {
        val vm = viewer()
        vm.pauseByHold()

        vm.toggleLanguageOverride("en")

        assertThat(vm.isHoldPaused.value).isTrue()
    }

    @Test
    fun `the pause survives a re-projection of the slide`() = runTest(dispatcher) {
        val vm = viewer()
        vm.pauseByHold()

        vm.toggleLanguageOverride("en")

        assertThat(vm.state.value.isPaused).isTrue()
    }

    @Test
    fun `swiping to another author resumes playback`() = runTest(dispatcher) {
        val vm = viewer()
        vm.pauseByHold()

        vm.onSwipe(StorySwipeAction.PreviousGroup)

        assertThat(vm.state.value.isPaused).isFalse()
        assertThat(vm.state.value.authorName).isEqualTo("name-a")
    }
}
