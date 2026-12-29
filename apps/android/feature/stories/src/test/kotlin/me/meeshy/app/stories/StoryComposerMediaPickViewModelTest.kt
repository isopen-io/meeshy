package me.meeshy.app.stories

import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.story.InMemoryStoryComposerDraftStore
import me.meeshy.sdk.story.StoryDraftConfirmation
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * R5 de #13863 et #15598 : un choix de média se lit sur la scène pendant qu'il se prépare, s'annule d'un ✕ qui libère
 * tout dans la même image ; posé, il s'envoie en arrière-plan, et un échec le laisse attendre sa file en offrant
 * « Réessayer » — ses octets sont gardés pour ce nouvel essai. Hors ligne, rien ne bloque : le média attend sa file.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryComposerMediaPickViewModelTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @get:Rule
    val folder = TemporaryFolder()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val session: SessionRepository = mockk(relaxed = true)
    private val media: StoryMediaUploader = mockk<StoryMediaUploader>(relaxed = true).also { it.answersEachFromWhole() }
    private val queue: MediaUploadQueue = mockk(relaxed = true)

    private fun viewModel(network: NetworkMonitor? = null): StoryComposerViewModel {
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
        return StoryComposerViewModel(
            mockk<StoryRepository>(relaxed = true), session, media, queue,
            mockk<WorkManager>(relaxed = true), InMemoryStoryComposerDraftStore(), mockk<MediaBlobStore>(relaxed = true),
            mockk<StoryDraftConfirmation>(relaxed = true), network = network,
        )
    }

    private fun onDisk(name: String): Pair<MediaUploadItem, File> {
        val dir = File(folder.root, MediaIntake.DIRECTORY).apply { mkdirs() }
        val file = File(dir, name).apply { writeBytes(byteArrayOf(1, 2, 3)) }
        return MediaUploadItem.onDisk(file, name, "image/jpeg") to file
    }

    private fun uploaded(id: String) = UploadedMedia(id, "https://cdn/$id", "image/jpeg", 1, 1, 1, null, null)

    @Test
    fun `while the chosen files are prepared their placeholder stands on the scene and a second pick is refused`() = runTest {
        val vm = viewModel()

        vm.onMediaChosen(chosen { CompletableDeferred<MediaUploadItem>().await() })
        vm.onMediaPicked(listOf(onDisk("b.jpg").first))

        assertThat(vm.state.value.incomingPlaceholder()).isNotNull()
        assertThat(vm.state.value.pendingUploads).isEmpty()
        assertThat(vm.state.value.canPublish).isFalse()
        assertThat(vm.state.value.errorMessage).isEqualTo(StoryComposerUploadReducer.INTAKE_BUSY)
    }

    /** Un choix de plusieurs fichiers dont chaque copie se finit quand le test le dit. */
    private class Series(count: Int) {
        val copies = List(count) { CompletableDeferred<MediaUploadItem?>() }
        var started = 0
        val choices = copies.mapIndexed { index, copy ->
            StoryMediaChoice(IncomingMediaHint("content://$index", isVideo = false)) {
                started++
                copy.await()
            }
        }
    }

    private fun StoryComposerViewModel.posed(): List<String> = state.value.pendingUploads.map { it.item.fileName }

    private fun neverUploads() {
        coEvery { media.upload(any(), any()) } coAnswers { CompletableDeferred<Unit>().await(); NetworkResult.Success(emptyList()) }
    }

    @Test
    fun `each media of a series lands as soon as its own copy is done, the others still show theirs coming (#26812)`() = runTest {
        neverUploads()
        val vm = viewModel()
        val series = Series(3)
        vm.onMediaChosen(series.choices)

        series.copies[0].complete(onDisk("a.jpg").first)

        assertThat(vm.posed()).containsExactly("a.jpg")
        val waiting = vm.state.value.incomingPlaceholder()!!
        assertThat(waiting.preview).isEqualTo("content://1")
        assertThat(waiting.more).isEqualTo(1)
        assertThat(vm.state.value.intakeBlocks).isTrue()
    }

    @Test
    fun `a media copied before the one chosen ahead of it waits, so the slides keep the order of the pick`() = runTest {
        neverUploads()
        val vm = viewModel()
        val series = Series(2)
        vm.onMediaChosen(series.choices)

        series.copies[1].complete(onDisk("b.jpg").first)
        assertThat(vm.posed()).isEmpty()
        series.copies[0].complete(onDisk("a.jpg").first)

        assertThat(vm.posed()).containsExactly("a.jpg", "b.jpg").inOrder()
        assertThat(vm.state.value.deck.slides.map { it.mediaIds.size }).containsExactly(1, 1)
        assertThat(vm.state.value.isPreparingMedia).isFalse()
        assertThat(vm.state.value.errorMessage).isNull()
    }

    @Test
    fun `a media that cannot be copied is said, and the others of the pick are still laid (#26812)`() = runTest {
        neverUploads()
        val vm = viewModel()
        val series = Series(3)
        vm.onMediaChosen(series.choices)

        series.copies[0].complete(null)
        series.copies[1].complete(onDisk("b.jpg").first)
        series.copies[2].complete(onDisk("c.jpg").first)

        assertThat(vm.posed()).containsExactly("b.jpg", "c.jpg").inOrder()
        assertThat(vm.state.value.selectedSlideBackdropMediaId).isNotNull()
        assertThat(vm.state.value.deck.slides).hasSize(2)
        assertThat(vm.state.value.errorMessage).isEqualTo(StoryComposerUploadReducer.SOME_MEDIA_LOST)
        assertThat(vm.state.value.intakeBlocks).isFalse()
    }

    @Test
    fun `a pick of which nothing can be copied says the media could not be added`() = runTest {
        val vm = viewModel()

        vm.onMediaChosen(chosen { throw IllegalStateException("gone") })

        assertThat(vm.state.value.errorMessage).isEqualTo(StoryComposerViewModel.MEDIA_FAILED)
        assertThat(vm.state.value.isPreparingMedia).isFalse()
        assertThat(vm.state.value.canRetryMedia).isFalse()
    }

    @Test
    fun `a large pick is copied three files at a time`() = runTest {
        neverUploads()
        val vm = viewModel()
        val series = Series(5)

        vm.onMediaChosen(series.choices)
        assertThat(series.started).isEqualTo(3)
        series.copies[0].complete(onDisk("a.jpg").first)

        assertThat(series.started).isEqualTo(4)
    }

    @Test
    fun `the placeholder stands before the provider has said what the file is, then shows what it is`() = runTest {
        val vm = viewModel()
        val type = CompletableDeferred<IncomingMediaHint>()

        vm.onMediaChosen(listOf(StoryMediaChoice(describe = { type.await() }) { CompletableDeferred<MediaUploadItem>().await() }))
        assertThat(vm.state.value.incomingPlaceholder()).isNotNull()
        type.complete(IncomingMediaHint.of("content://v", "video/mp4"))

        assertThat(vm.state.value.incomingPlaceholder()!!.isVideo).isTrue()
    }

    @Test
    fun `a refused choice gives back what it held`() = runTest {
        val vm = viewModel()
        var discarded = 0
        vm.onMediaChosen(chosen { CompletableDeferred<MediaUploadItem>().await() })

        vm.onMediaChosen(listOf(StoryMediaChoice(discard = { discarded++ }) { null }))

        assertThat(discarded).isEqualTo(1)
    }

    @Test
    fun `the cross cancels the preparation and frees everything in the same frame, the chosen bytes released`() = runTest {
        val vm = viewModel()
        val copied = CompletableDeferred<MediaUploadItem>()
        vm.onMediaChosen(chosen { copied.await() })

        vm.onCancelMediaPick()
        val (item, file) = onDisk("a.jpg")
        copied.complete(item)

        val state = vm.state.value
        assertThat(state.isPreparingMedia).isFalse()
        assertThat(state.incomingPlaceholder()).isNull()
        assertThat(state.deck.selectedSlide.mediaIds).isEmpty()
        assertThat(state.errorMessage).isNull()
        assertThat(state.canRetryMedia).isFalse()
        assertThat(file.exists()).isFalse()
    }

    @Test
    fun `a failure leaves the media waiting on the scene, says so, and keeps the bytes for a retry that lands the media`() = runTest {
        val vm = viewModel()
        var attempts = 0
        coEvery { media.upload(any(), any()) } coAnswers {
            attempts++
            if (attempts == 1) throw IllegalStateException("boom") else NetworkResult.Success(listOf(uploaded("m1")))
        }
        val (item, file) = onDisk("a.jpg")
        vm.onMediaPicked(listOf(item))

        assertThat(vm.state.value.incomingPlaceholder()).isNull()
        assertThat(vm.state.value.errorMessage).isEqualTo(StoryComposerViewModel.MEDIA_FAILED)
        assertThat(vm.state.value.canRetryMedia).isTrue()
        assertThat(file.exists()).isTrue()

        vm.onRetryMediaPick()

        assertThat(vm.state.value.selectedSlideBackdropMediaId).isEqualTo("m1")
        assertThat(vm.state.value.errorMessage).isNull()
        assertThat(vm.state.value.canRetryMedia).isFalse()
        assertThat(file.exists()).isFalse()
    }

    @Test
    fun `a new pick after a failure keeps the failed media waiting on the scene`() = runTest {
        val vm = viewModel()
        coEvery { media.upload(any(), any()) } throws IllegalStateException("boom")
        val (first, file) = onDisk("a.jpg")
        vm.onMediaPicked(listOf(first))

        coEvery { media.upload(any(), any()) } returns NetworkResult.Success(listOf(uploaded("m2")))
        vm.onMediaPicked(listOf(onDisk("b.jpg").first))

        assertThat(file.exists()).isTrue()
        assertThat(vm.state.value.pendingUploads.map { it.item }).containsExactly(first)
        assertThat(vm.state.value.attachments.map { it.id }).containsExactly("m2")
    }

    @Test
    fun `a media whose location cannot be removed offers no retry, the same bytes would be refused again`() = runTest {
        val vm = viewModel()
        coEvery { media.upload(any(), any()) } returns NetworkResult.Failure(ApiError(message = "no", code = "IMAGE_LOCATION_NOT_REMOVABLE"))

        vm.onMediaPicked(listOf(onDisk("a.jpg").first))

        assertThat(vm.state.value.canRetryMedia).isFalse()
    }

    @Test
    fun `offline the media waits on the scene and nothing is blocked`() = runTest {
        val vm = viewModel(network = InMemoryNetworkMonitor(initialOnline = false))
        coEvery { media.upload(any(), any()) } returns NetworkResult.Failure(ApiError(message = "offline"))

        vm.onMediaPicked(listOf(onDisk("a.jpg").first))

        val state = vm.state.value
        assertThat(state.isPreparingMedia).isFalse()
        assertThat(state.incomingPlaceholder()).isNull()
        assertThat(state.selectedSlidePending).hasSize(1)
        assertThat(state.pendingPhase(state.selectedSlidePending.single().cmid)).isEqualTo(PendingUploadPhase.OFFLINE)
        assertThat(state.canRetryMedia).isFalse()
    }
}
