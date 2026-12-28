package me.meeshy.app.stories

import androidx.lifecycle.SavedStateHandle
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import java.time.Instant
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
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.MeeshyImageVariant
import me.meeshy.sdk.model.PrivacyPreferences
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.privacy.InMemoryPrivacyPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.story.StoryRepository
import me.meeshy.sdk.story.StorySlideImpressions
import me.meeshy.sdk.story.StoryViewReporting
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Ce que le lecteur de stories envoie en regardant (#26654), et l'adresse qu'il peint (#26656). */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryViewerOwnViewsAndAddressesTest {

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val storyRepository: StoryRepository = mockk(relaxed = true)
    private val postRepository: PostRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true)
    private val socialSocket: SocialSocketManager = mockk(relaxed = true) {
        every { storyReacted } returns MutableSharedFlow()
        every { storyUnreacted } returns MutableSharedFlow()
        every { storyTranslationUpdated } returns MutableSharedFlow()
        every { storyDeleted } returns MutableSharedFlow()
        every { storyUpdated } returns MutableSharedFlow()
    }

    private class Reporter : StoryViewReporting {
        val sent = mutableListOf<String>()
        val greyed = mutableListOf<String>()
        override suspend fun report(storyId: String) { sent += storyId }
        override suspend fun seenHereOnly(storyId: String) { greyed += storyId }
    }

    private val reporter = Reporter()
    private val impressions = mutableListOf<String>()
    private val clock = object : CacheClock {
        var now = 0L
        override fun nowMillis(): Long = now
    }

    private fun story(id: String, authorId: String, media: List<ApiPostMedia> = emptyList(), repostOf: ApiRepostOf? = null) = ApiPost(
        id = id,
        type = "STORY",
        content = "text-$id",
        createdAt = Instant.now().minusSeconds(60).toString(),
        author = ApiAuthor(id = authorId, username = "name-$authorId"),
        isViewedByMe = false,
        media = media,
        repostOf = repostOf,
    )

    private fun viewer(post: ApiPost, screenPx: Int = 0): StoryViewerViewModel {
        every { session.currentUser } returns MutableStateFlow(null)
        every { session.currentUserId } returns "me"
        coEvery { storyRepository.list(any(), any()) } returns NetworkResult.Success(listOf(post))
        return StoryViewerViewModel(
            storyRepository,
            postRepository,
            session,
            socialSocket,
            MeeshyConfig(),
            mockk(relaxed = true),
            clock,
            InMemoryPrivacyPreferencesStore(PrivacyPreferences(allowAnalytics = true)),
            SavedStateHandle(mapOf(StoryViewerViewModel.USER_ID_ARG to post.author!!.id)),
            viewReporter = reporter,
            slideImpressions = StorySlideImpressions { impressions += it },
            screenWidth = StoryScreenWidth { screenPx },
        )
    }

    private fun watch(vm: StoryViewerViewModel) {
        vm.markCurrentViewed()
        clock.now += 1_000
        vm.endCurrentDwell()
    }

    @Test
    fun `regarder ma propre story la grise sans rien envoyer`() = runTest {
        watch(viewer(story("s1", authorId = "me")))

        assertThat(reporter.sent).isEmpty()
        assertThat(reporter.greyed).containsExactly("s1")
        assertThat(impressions).isEmpty()
        coVerify(exactly = 0) { postRepository.viewPost(any(), any()) }
    }

    @Test
    fun `regarder ma republication envoie la vue, qui credite l original`() = runTest {
        watch(viewer(story("s1", authorId = "me", repostOf = ApiRepostOf(id = "origine"))))

        assertThat(reporter.sent).containsExactly("s1")
        coVerify(exactly = 1) { postRepository.viewPost("s1", 1_000) }
    }

    @Test
    fun `regarder la story d un autre envoie la vue`() = runTest {
        watch(viewer(story("s1", authorId = "lea")))

        assertThat(reporter.sent).containsExactly("s1")
        assertThat(impressions).containsExactly("s1")
    }

    private val photo = ApiPostMedia(
        id = "m1",
        mimeType = "image/jpeg",
        fileUrl = "https://c/a.jpg",
        width = 2250,
        height = 4000,
        imageVariants = listOf(MeeshyImageVariant(640, 1138, "https://c/a-640.webp", 1), MeeshyImageVariant(1080, 1920, "https://c/a-1080.webp", 1)),
    )

    @Test
    fun `le lecteur peint la variante a la taille de l ecran et son arrivee ouvre la lecture`() = runTest {
        val vm = viewer(story("s1", authorId = "lea", media = listOf(photo)), screenPx = 1080)

        assertThat(vm.state.value.current?.imageUrl).isEqualTo("https://c/a-1080.webp")
        assertThat(vm.state.value.canAutoAdvance).isFalse()
        vm.onImageResolved("https://c/a-1080.webp")
        assertThat(vm.state.value.canAutoAdvance).isTrue()
    }

    @Test
    fun `ce qui s exporte garde le fichier d origine`() = runTest {
        val vm = viewer(story("s1", authorId = "lea", media = listOf(photo)), screenPx = 1080)
        val item = vm.rawItem("s1")!!

        assertThat(item.media.single().url).isEqualTo("https://c/a.jpg")
        val scene = StoryExportScene.of(item, vm.state.value.current!!, null)
        assertThat(scene.slide.imageUrl).isEqualTo("https://c/a.jpg")
    }
}
