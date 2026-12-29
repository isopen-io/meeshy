package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.scene.SceneContentCard
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkFacts
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.scene.SceneTypedLink
import me.meeshy.sdk.model.scene.StoryElementTiming
import org.junit.Test

/**
 * #26804 — un texte de scène qui EST une adresse devient un lien posé quand on finit de l'écrire, à sa place ; une phrase
 * reste une phrase, une mention une mention, et un texte qu'on a rendu à l'auteur n'est pas repris.
 */
class StoryTypedLinkReducerTest {

    private class Scene(var state: StoryComposerUiState) {
        val born = mutableListOf<StoryBornLink>()

        fun does(next: (StoryComposerUiState) -> StoryComposerUiState): Scene {
            val settled = StoryTypedLinkReducer.settled(state, StoryComposerTextReducer.blankLeftBehind(state, next(state))) { "born" }
            settled.born?.let(born::add)
            state = settled.state
            return this
        }

        fun writes(words: String, id: String = "t"): Scene =
            does { StoryComposerTextReducer.added(it, id) }.does { StoryComposerTextReducer.typed(it, words) }

        fun leaves(): Scene = does(StoryComposerTextReducer::deselected)

        val texts get() = state.deck.slides.flatMap { it.elements }
        val stickers get() = state.deck.slides.flatMap { it.stickers }
    }

    private fun scene(vararg texts: StoryTextElement) = Scene(
        StoryComposerUiState(deck = StorySlideDeck(listOf(StorySlide(id = "s1", elements = texts.toList())), "s1")),
    )

    @Test
    fun `an address left becomes a link where the text was`() {
        val scene = scene().writes("un.fr/menu").does { state ->
            state.copy(
                deck = state.deck.updateTextElement("t") {
                    it.copy(x = 0.3f, y = 0.7f, scale = 1.5f, rotationDeg = 12f, zIndex = 4, timing = StoryElementTiming(1f, 3f))
                },
            )
        }.leaves()

        assertThat(scene.texts).isEmpty()
        val link = scene.stickers.single()
        assertThat(link.id).isEqualTo("born")
        assertThat(link.templateId).isEqualTo(SceneLinkStyle.CARD)
        assertThat(link.emoji).isEqualTo("🔗")
        assertThat(link.slots).containsExactly(SceneLink.URL_SLOT, "https://un.fr/menu", SceneLink.HOST_SLOT, "un.fr")
        assertThat(listOf(link.x, link.y, link.rotationDeg)).containsExactly(0.3f, 0.7f, 12f).inOrder()
        assertThat(link.scale).isWithin(1e-4f).of(1.5f)
        assertThat(link.zIndex).isEqualTo(4)
        assertThat(link.timing).isEqualTo(StoryElementTiming(1f, 3f))
        assertThat(scene.state.selectedStickerId).isEqualTo("born")
        assertThat(scene.born).containsExactly(StoryBornLink("born", SceneTypedLink("https://un.fr/menu", "un.fr")))
    }

    @Test
    fun `an address keeps its letters while it is still written, moved or framed`() {
        val scene = scene().writes("https://exemple.fr")
        assertThat(scene.texts).hasSize(1)

        scene.does(StoryComposerTextReducer::suspendedForManipulation).does { StoryComposerTextReducer.moved(it, "t", 0.1f, 0f) }
        assertThat(scene.stickers).isEmpty()

        scene.leaves()
        assertThat(scene.stickers).hasSize(1)
    }

    @Test
    fun `a sentence that holds an address stays a sentence`() {
        val scene = scene().writes("va voir exemple.fr").leaves()

        assertThat(scene.texts.single().text).isEqualTo("va voir exemple.fr")
        assertThat(scene.stickers).isEmpty()
        assertThat(scene.born).isEmpty()
    }

    @Test
    fun `a mention rewritten as an address stays a mention`() {
        val scene = scene(StoryTextElement(id = "m", text = "@lea", referenceUserId = "u1"))
            .does { StoryComposerTextReducer.selected(it, "m") }
            .does { StoryComposerTextReducer.typed(it, "lea.fr") }
            .leaves()

        assertThat(scene.texts.single().referenceUserId).isEqualTo("u1")
        assertThat(scene.stickers).isEmpty()
    }

    @Test
    fun `an address already there is not taken back by opening and closing it`() {
        val scene = scene(StoryTextElement(id = "t", text = "exemple.fr"))
            .does { StoryComposerTextReducer.tapped(it, "t") }
            .does { StoryComposerTextReducer.tapped(it, "t") }
            .leaves()

        assertThat(scene.texts.single().text).isEqualTo("exemple.fr")
        assertThat(scene.stickers).isEmpty()
    }

    @Test
    fun `an undo ends the writing without converting it again`() {
        val before = scene().writes("exemple.fr")
        val snapshot = before.state.snapshot()
        val after = before.leaves()

        val restored = Scene(after.state.restoredTo(snapshot)).does { it }

        assertThat(restored.texts.single().text).isEqualTo("exemple.fr")
        assertThat(restored.stickers).isEmpty()
        assertThat(restored.state.typingEntry).isNull()
    }

    @Test
    fun `choosing another object converts the address and leaves that choice alone`() {
        val scene = scene().writes("exemple.fr").does { StoryComposerStickerReducer.added(it, "😀", id = "smile") }

        assertThat(scene.texts).isEmpty()
        assertThat(scene.stickers.map { it.id }).containsExactly("smile", "born")
        assertThat(scene.state.selectedStickerId).isEqualTo("smile")
    }

    @Test
    fun `an address left by changing slide becomes a link on its own slide`() {
        val two = StorySlideDeck(listOf(StorySlide(id = "s1"), StorySlide(id = "s2")), "s1")
        val scene = Scene(StoryComposerUiState(deck = two)).writes("exemple.fr").does { state -> state.withDeckTransform { it.select("s2") } }

        assertThat(scene.state.deck.slides.first { it.id == "s1" }.stickers.single().templateId).isEqualTo(SceneLinkStyle.CARD)
        assertThat(scene.state.deck.selectedSlide.stickers).isEmpty()
        assertThat(scene.state.selectedStickerId).isNull()
    }

    @Test
    fun `a slide full of stickers keeps the address as a text`() {
        val full = List(StorySlideDeck.MAX_STICKERS_PER_SLIDE) { StoryStickerElement(id = "k$it", emoji = "😀") }
        val scene = Scene(StoryComposerUiState(deck = StorySlideDeck(listOf(StorySlide(id = "s1", stickers = full)), "s1")))
            .writes("exemple.fr").leaves()

        assertThat(scene.texts.single().text).isEqualTo("exemple.fr")
        assertThat(scene.stickers).hasSize(StorySlideDeck.MAX_STICKERS_PER_SLIDE)
    }

    @Test
    fun `an address that opens a publication poses its card`() {
        val scene = scene().writes("https://meeshy.me/reel/66f0c0ffee0000000000beef").leaves()

        val card = scene.stickers.single()
        assertThat(SceneContentCard.of(card.templateId, card.slots)).isEqualTo(SceneContentRef("66f0c0ffee0000000000beef", PostType.REEL))
    }

    @Test
    fun `the title read later completes the link, at the size its author gave it`() {
        val scene = scene().writes("exemple.fr").leaves()
        val resized = scene.state.deck.updateSticker("born") { it.copy(scale = it.scale * 2f) }

        val completed = StoryTypedLinkReducer.completed(resized, scene.born.single(), SceneLinkFacts(title = "Le menu"))

        val link = completed.selectedSlide.stickers.single()
        assertThat(link.slots).containsEntry(SceneLink.TITLE_SLOT, "Le menu")
        assertThat(link.scale).isWithin(1e-4f).of(2f)
    }

    @Test
    fun `a title read too late touches neither another address nor a deleted link`() {
        val scene = scene().writes("exemple.fr").leaves()
        val born = scene.born.single()
        val elsewhere = scene.state.deck.updateSticker("born") { it.copy(slots = SceneLink.slots("https://autre.fr", null).orEmpty()) }
        val facts = SceneLinkFacts(title = "Le menu")

        assertThat(StoryTypedLinkReducer.completed(elsewhere, born, facts)).isEqualTo(elsewhere)
        assertThat(StoryTypedLinkReducer.completed(StorySlideDeck.single("s"), born, facts)).isEqualTo(StorySlideDeck.single("s"))
    }

    @Test
    fun `a followed link completes into the publication it opens`() {
        val scene = scene().writes("https://meeshy.me/l/abc123").leaves()
        val ref = SceneContentRef("66f0c0ffee0000000000beef", PostType.POST)

        val card = StoryTypedLinkReducer.completed(scene.state.deck, scene.born.single(), SceneLinkFacts(publication = ref)).selectedSlide.stickers.single()

        assertThat(SceneContentCard.of(card.templateId, card.slots)).isEqualTo(ref)
    }
}
