package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.StoryTextEffect
import me.meeshy.sdk.model.composer.ComposerObjectKind
import me.meeshy.sdk.model.scene.SceneContentCard
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.scene.SceneMentionVariant
import me.meeshy.sdk.model.scene.StoryTextBackground
import org.junit.Test

/** #26804, #26805 — changer de forme : un lien change de gabarit, une mention d'apparence, tout autre objet n'en a qu'une. */
class StoryComposerStyleReducerTest {

    private val slots = SceneLink.slots("https://exemple.fr/menu", "Le menu").orEmpty()
    private val link = StoryStickerElement(
        id = "l", emoji = "🔗", templateId = SceneLinkStyle.CARD, slots = slots, x = 0.2f, y = 0.8f, scale = 1.4f, rotationDeg = 9f, zIndex = 3,
    )
    private val mention = StoryTextElement(id = "m", text = "ma Léa", referenceUserId = "u1", x = 0.4f, y = 0.6f, scale = 1.2f, zIndex = 5)

    private fun state(vararg stickers: StoryStickerElement, texts: List<StoryTextElement> = emptyList()) = StoryComposerUiState(
        deck = StorySlideDeck(listOf(StorySlide(id = "s", elements = texts, stickers = stickers.toList())), "s"),
    )

    private fun stickerRef(id: String) = SceneObjectRef(ComposerObjectKind.STICKER, id)
    private fun textRef(id: String) = SceneObjectRef(ComposerObjectKind.TEXT, id)

    @Test
    fun `a link goes through its six forms and back, its address, place and size untouched`() {
        val seen = generateSequence(state(link)) { StoryComposerStyleReducer.next(it, stickerRef("l")) }
            .take(SceneLinkStyle.ordered.size + 1).map { it.deck.selectedSlide.stickers.single() }.toList()

        assertThat(seen.map { it.templateId }).isEqualTo(SceneLinkStyle.ordered + SceneLinkStyle.CARD)
        assertThat(seen.map { it.copy(templateId = SceneLinkStyle.CARD) }.distinct()).containsExactly(link)
    }

    @Test
    fun `a mention goes through its six looks and back, its person and its words untouched`() {
        val dressed = mention.wearing(SceneMentionVariant.ordered.first().look)
        val seen = generateSequence(state(texts = listOf(dressed))) { StoryComposerStyleReducer.next(it, textRef("m")) }
            .take(SceneMentionVariant.ordered.size + 1).map { it.deck.selectedSlide.elements.single() }.toList()

        assertThat(seen.map { SceneMentionVariant.of(it.mentionLook)?.id })
            .containsExactly("brand", "light", "dark", "outline", "neon", "note", "brand").inOrder()
        assertThat(seen.map { listOf(it.text, it.referenceUserId, it.x, it.y, it.scale, it.zIndex) }.distinct()).hasSize(1)
        assertThat(seen.last()).isEqualTo(dressed)
    }

    @Test
    fun `the neon look publishes its own effect, and leaves it with the next one`() {
        val neon = mention.wearing(SceneMentionVariant.ordered.first { it.id == "neon" }.look)
        assertThat(neon.shownEffect).isEqualTo(StoryTextEffect.NEON_PINK)
        assertThat(neon.toTextObject(sourceLanguage = "fr").textEffect).isEqualTo("neonPink")

        val note = neon.wearing(SceneMentionVariant.ordered.first { it.id == "note" }.look)
        assertThat(note.toTextObject(sourceLanguage = "fr").textEffect).isNull()
    }

    @Test
    fun `a mention its author redrew starts again from the first look`() {
        val glassy = mention.copy(background = StoryTextBackground.Glass(12.0))

        val next = StoryComposerStyleReducer.next(state(texts = listOf(glassy)), textRef("m")).deck.selectedSlide.elements.single()

        assertThat(SceneMentionVariant.of(next.mentionLook)?.id).isEqualTo("brand")
    }

    @Test
    fun `the card of a publication has other forms too, and comes back`() {
        val card = link.copy(slots = SceneContentCard.slots("https://meeshy.me", me.meeshy.sdk.model.PostType.POST, "66f0c0ffee0000000000beef"))
        val states = generateSequence(state(card)) { StoryComposerStyleReducer.next(it, stickerRef("l")) }.take(7).toList()

        assertThat(states[1].deck.selectedSlide.stickers.single().templateId).isEqualTo(SceneLinkStyle.PILL)
        assertThat(states.last().deck.selectedSlide.stickers.single()).isEqualTo(card)
    }

    @Test
    fun `any other object has one form`() {
        val plain = state(
            StoryStickerElement(id = "e", emoji = "😀"),
            StoryStickerElement(id = "clock", emoji = "🕐", templateId = "time.digital"),
            link.copy(id = "hostile", slots = mapOf(SceneLink.URL_SLOT to "javascript:alert(1)")),
            texts = listOf(StoryTextElement(id = "t", text = "Bonjour")),
        )
        val refs = listOf(stickerRef("e"), stickerRef("clock"), stickerRef("hostile"), stickerRef("ghost"), textRef("t"), SceneObjectRef(ComposerObjectKind.MEDIA, "e"))

        refs.forEach { ref ->
            assertThat(StoryComposerStyleReducer.offers(plain.deck.selectedSlide, ref)).isFalse()
            assertThat(StoryComposerStyleReducer.next(plain, ref)).isSameInstanceAs(plain)
        }
    }

    @Test
    fun `a style chosen by hand takes its own effect back`() {
        val neon = mention.wearing(SceneMentionVariant.ordered.first { it.id == "neon" }.look)

        val styled = StoryComposerTextReducer.styled(state(texts = listOf(neon)), "m", StoryTextStyle.BOLD).deck.selectedSlide.elements.single()

        assertThat(styled.effect).isNull()
        assertThat(styled.toTextObject(sourceLanguage = "fr").textEffect).isNull()
    }

    @Test
    fun `an emoji chosen for a posed link replaces it`() {
        val swapped = StoryComposerStickerReducer.swapped(state(link), "l", "🎉").deck.selectedSlide.stickers.single()

        assertThat(swapped).isEqualTo(link.copy(emoji = "🎉", templateId = "", slots = emptyMap(), animation = null))
    }
}
