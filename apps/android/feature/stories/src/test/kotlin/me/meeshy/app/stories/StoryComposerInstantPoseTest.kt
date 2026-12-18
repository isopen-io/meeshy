package me.meeshy.app.stories

import androidx.work.WorkManager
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
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.story.InMemoryStoryComposerDraftStore
import me.meeshy.sdk.story.StoryDraftConfirmation
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #22970 — un Instant de Mee choisi sur la scène s'y POSE, comme iOS (`SceneStickerPose`, `.instant`) : son image fixe et
 * ses mots en sticker IMAGE de provenance `mee`, ou son emoji quand le film ne se lit pas. Il ne tombait plus dans le vide.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryComposerInstantPoseTest {

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    private val session: SessionRepository = mockk(relaxed = true)
    private val media: StoryMediaUploader = mockk<StoryMediaUploader>(relaxed = true).also { it.answersEachFromWhole() }
    private val images: StoryStickerImages = mockk(relaxed = true)
    private val slots = mapOf("message" to "Coucou")
    private val png = MediaUploadItem(byteArrayOf(1, 2), "sticker.png", "image/png")

    private fun viewModel(): StoryComposerViewModel {
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
        return StoryComposerViewModel(
            mockk<StoryRepository>(relaxed = true), session, media, mockk<MediaUploadQueue>(relaxed = true),
            mockk<WorkManager>(relaxed = true), InMemoryStoryComposerDraftStore(), mockk<MediaBlobStore>(relaxed = true),
            mockk<StoryDraftConfirmation>(relaxed = true),
        )
    }

    private fun StoryComposerViewModel.stickers() = state.value.deck.selectedSlide.stickers

    @Test
    fun `un Instant se pose en sticker image de Mee, avec son image fixe, puis part avec son media`() = runTest {
        coEvery { images.instantPose("instant-bonjour", slots) } returns
            StickerImagePose(StoryStickerImages.PROVIDER_MEE, "🌅", "file:///cache/instant.png") { png }
        coEvery { media.upload(any(), any()) } returns
            NetworkResult.Success(listOf(UploadedMedia("pm-9", "https://cdn/pm-9.png", "image/png", 2, 1, 1, null, null)))
        val vm = viewModel()

        vm.onStickerRoute(StickerChoiceRoute.InstantImage("instant-bonjour", slots), images) { null }

        val wire = vm.stickers().single().toSticker()
        assertThat(wire.postMediaId).isEqualTo("pm-9")
        assertThat(wire.provider).isEqualTo("mee")
        assertThat(wire.emoji).isEqualTo("🌅")
        assertThat(wire.templateId).isEmpty()
    }

    @Test
    fun `un Instant dont le film ne se lit pas se pose en emoji, comme iOS`() = runTest {
        coEvery { images.instantPose("instant-bonjour", slots) } returns null
        val vm = viewModel()

        vm.onStickerRoute(StickerChoiceRoute.InstantImage("instant-bonjour", slots), images) { null }

        val sticker = vm.stickers().single()
        assertThat(sticker.emoji).isEqualTo("🌅")
        assertThat(sticker.postMediaId).isEmpty()
        assertThat(sticker.imageUrl).isNull()
    }

    @Test
    fun `un Instant inconnu ne pose rien`() = runTest {
        coEvery { images.instantPose(any(), any()) } returns null
        val vm = viewModel()

        vm.onStickerRoute(StickerChoiceRoute.InstantImage("instant-inconnu", emptyMap()), images) { null }

        assertThat(vm.stickers()).isEmpty()
    }
}
