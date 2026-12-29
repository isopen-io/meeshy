package me.meeshy.app.stories

import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.composer.ComposerObjectKind
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkFacts
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.story.InMemoryStoryComposerDraftStore
import me.meeshy.sdk.story.StoryDraftConfirmation
import me.meeshy.sdk.story.StoryRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #26804 — dans le composeur : finir d'écrire une adresse la pose en lien, un cran d'annulation la rend en texte, pour de bon. */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryComposerBornLinkTest {

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun composer(): StoryComposerViewModel {
        val session: SessionRepository = mockk(relaxed = true)
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
        return StoryComposerViewModel(
            mockk<StoryRepository>(relaxed = true), session, mockk(relaxed = true), mockk<MediaUploadQueue>(relaxed = true),
            mockk<WorkManager>(relaxed = true), InMemoryStoryComposerDraftStore(), mockk<MediaBlobStore>(relaxed = true),
            mockk<StoryDraftConfirmation>(relaxed = true), BlockCache(),
        ).also { it.onEnterComposer() }
    }

    private val StoryComposerViewModel.texts get() = state.value.deck.selectedSlide.elements.map { it.text }
    private val StoryComposerViewModel.links get() = state.value.deck.selectedSlide.stickers.filter { it.isPosedLink }

    @Test
    fun `one undo gives the text back, and leaving it again does not take it`() {
        val vm = composer()
        vm.addWrittenText("exemple.fr")
        vm.onDeselectTextElement()
        assertThat(vm.texts).isEmpty()
        assertThat(vm.links.single().templateId).isEqualTo(SceneLinkStyle.CARD)

        vm.onUndo()
        assertThat(vm.texts).containsExactly("exemple.fr")
        assertThat(vm.links).isEmpty()

        val id = vm.state.value.deck.selectedSlide.elements.single().id
        vm.onSelectTextElement(id)
        vm.onDeselectTextElement()
        assertThat(vm.texts).containsExactly("exemple.fr")
    }

    @Test
    fun `the keyboard put away keeps the words, the scene touched poses the link`() {
        val vm = composer()
        vm.addWrittenText("exemple.fr")

        vm.onInlineEditSuspended()
        assertThat(vm.texts).containsExactly("exemple.fr")

        vm.onSceneBackgroundTap()
        assertThat(vm.links).hasSize(1)
    }

    @Test
    fun `the title read later is no undo step of its own`() = runTest(UnconfinedTestDispatcher()) {
        val vm = composer()
        val born = mutableListOf<StoryBornLink>()
        backgroundScope.launch { vm.bornLinks.toList(born) }
        vm.addWrittenText("exemple.fr")
        vm.onDeselectTextElement()

        vm.onBornLinkRead(born.single(), SceneLinkFacts(title = "Le menu"))
        assertThat(vm.links.single().slots).containsEntry(SceneLink.TITLE_SLOT, "Le menu")

        vm.onUndo()
        assertThat(vm.texts).containsExactly("exemple.fr")
        vm.onRedo()
        assertThat(vm.links.single().slots).containsEntry(SceneLink.TITLE_SLOT, "Le menu")
    }

    @Test
    fun `a change of form is one undo step`() {
        val vm = composer()
        vm.onAddTemplateSticker(SceneLinkStyle.CARD, SceneLink.slots("https://exemple.fr", null).orEmpty())
        val ref = SceneObjectRef(ComposerObjectKind.STICKER, vm.links.single().id)

        vm.styleChange(vm.state.value.deck.selectedSlide, ref)!!.invoke()
        assertThat(vm.links.single().templateId).isEqualTo(SceneLinkStyle.PILL)

        vm.onUndo()
        assertThat(vm.links.single().templateId).isEqualTo(SceneLinkStyle.CARD)
    }
}
