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
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.post.InMemoryPostComposerDraftStore
import me.meeshy.sdk.publication.PublicationOutbox
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.story.InMemoryStoryComposerDraftStore
import me.meeshy.sdk.story.StoryDraftConfirmation
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #22290 — Publier est ABSENT d'une scène vide, comme sur iOS (#17111, `ComposerPillGrammar.publishIsShown`,
 * `MeeshyComposerHost+Socle.socleHasNothingToPublish`) : ni gris, ni toast ; il paraît dès qu'il y a quelque chose à
 * publier. Il reste posé pendant l'envoi, et quand une audience nominative vide est la raison du refus — elle seule
 * n'est signalée par rien d'autre à l'écran.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryComposerPublishPresenceTest {
    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val repo: StoryRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true)

    private fun viewModel(): StoryComposerViewModel {
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
        return StoryComposerViewModel(
            repo, session, mockk<StoryMediaUploader>(relaxed = true), mockk<MediaUploadQueue>(relaxed = true), mockk<WorkManager>(relaxed = true),
            InMemoryStoryComposerDraftStore(), mockk<MediaBlobStore>(relaxed = true), mockk<StoryDraftConfirmation>(relaxed = true), BlockCache(),
            publications = mockk<PublicationOutbox>(relaxed = true), postDrafts = InMemoryPostComposerDraftStore(),
        )
    }

    @Test
    fun `an empty scene does not show Publier at all`() {
        assertThat(viewModel().state.value.showsPublish).isFalse()
    }

    @Test
    fun `Publier appears as soon as the scene holds something to publish`() {
        val vm = viewModel()

        vm.onAddSticker("🔥")

        assertThat(vm.state.value.showsPublish).isTrue()
    }

    @Test
    fun `an empty scene with a named audience left without anyone keeps Publier, to say why it is refused`() {
        val vm = viewModel()

        vm.onVisibilityChange(StoryVisibility.ONLY)

        assertThat(vm.state.value.showsPublish).isTrue()
    }

    @Test
    fun `Publier stays while the composition leaves`() = runTest {
        val gate = CompletableDeferred<String>()
        coEvery { repo.enqueuePublish(any(), any()) } coAnswers { gate.await() }
        val vm = viewModel()
        vm.onAddSticker("🔥")

        vm.publish()

        assertThat(vm.state.value.isPublishing).isTrue()
        assertThat(vm.state.value.showsPublish).isTrue()
        gate.complete("cmid")
    }
}
