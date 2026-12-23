package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardLinkPlace
import me.meeshy.sdk.model.imagine.ImagerLink
import org.junit.Test

/** #26088 § 4 et § 8 — la carte d'un contenu Meeshy public dans une carte Imager, et la pastille du type. */
class CardContentLayoutTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }
    private val link = requireNotNull(ImagerLink.of("https://meeshy.me/feeds/post/507f1f77bcf86cd799439011"))
    private val picture = CardMedia(CardWebLink.MEDIA_ID, CardMediaKind.IMAGE, "https://cdn.test/i.jpg")
    private val post = CardLinkContent(CardKind.REEL, "Réel", "Awa Diallo", "Le marché de Dakar, ce matin.", 2.0 / 3, CardLinkPlay(42.0), likes = 12, favorites = 3)

    private fun input(
        content: CardLinkContent = post, image: CardMedia? = picture, aspect: CardAspect = CardAspect.AUTO, text: String = "Regarde", kind: CardKindInput? = null,
        reply: String = text, title: String? = null,
    ) = CardInput(
        quoted = null, reply = CardPart("Koffi", reply), template = CardTemplates.defaultId, handle = "moi", aspect = aspect, title = title, kind = kind,
        webLink = CardWebLink(form = CardLinkForm.CONTENT, place = CardLinkPlace.BELOW, link = link, preview = CardLinkPreview("T", "D", image, content)),
    )

    private fun layout(input: CardInput) = CardLayoutEngine.layout(input, measure)
    private fun CardLayout.texts() = ops.filterIsInstance<CardOp.Text>().map { it.text }
    private fun CardLayout.zone() = regions.single { it.part == CardPartId.WEB_LINK }

    @Test
    fun `it shows the author, the type, the words, what it is worth and how long it lasts`() {
        val texts = layout(input()).texts()

        assertThat(texts).containsAtLeast("Awa Diallo", "Réel", "Le marché de Dakar, ce matin.", "12", "3", "0:42", "AD")
        assertThat(texts).doesNotContain("T")
        assertThat(layout(input()).ops.filterIsInstance<CardOp.Glyph>().map { it.glyph })
            .containsAtLeast(CardGlyph.REEL, CardGlyph.PLAY, CardGlyph.LIKES, CardGlyph.FAVORITES)
    }

    @Test
    fun `the visual never takes more than sixty-two percent of the useful height`() {
        for (aspect in CardAspect.entries) {
            val card = layout(input(aspect = aspect, text = ""))
            val height = card.ops.filterIsInstance<CardOp.Picture>().filter { it.media.id == CardWebLink.MEDIA_ID }.maxOfOrNull { it.height } ?: 0.0
            assertThat(height).isAtMost(CardCanvas(aspect, verticalHeader = false, unbounded = false).mediaBudget * 0.62 + 1)
        }
    }

    @Test
    fun `what nobody liked says nothing, and a photo has no player`() {
        val card = layout(input(post.copy(likes = 0, favorites = 0, video = null)))

        assertThat(card.ops.filterIsInstance<CardOp.Glyph>().map { it.glyph }).containsExactly(CardGlyph.REEL)
        assertThat(card.texts()).doesNotContain("0")
    }

    @Test
    fun `without a picture it is written, with the player of its sound`() {
        val card = layout(input(post.copy(kind = CardKind.POST, video = null, sound = CardLinkPlay(9.0)), image = null))

        assertThat(card.ops.filterIsInstance<CardOp.Picture>()).isEmpty()
        assertThat(card.texts()).containsAtLeast("Awa Diallo", "0:09", "Le marché de Dakar, ce matin.")
        assertThat(card.ops.filterIsInstance<CardOp.Glyph>().map { it.glyph }).contains(CardGlyph.PLAY)
    }

    @Test
    fun `it always holds in a fixed card, even beside a long text`() {
        for (aspect in CardAspect.entries) for (count in listOf(0, 1, 10, 60)) for (image in listOf(picture, null)) {
            val card = layout(input(aspect = aspect, image = image, text = "Une phrase de plus. ".repeat(count)))
            assertThat(card.zone().y + card.zone().height).isAtMost(card.height)
        }
    }

    @Test
    fun `the type heads the card, twenty-eight above what follows`() {
        val badge = CardKindInput(CardKind.STORY, icon = true, label = "Story")
        val card = layout(input(kind = badge, title = "Sortie"))
        val zone = card.regions.single { it.part == CardPartId.KIND }

        assertThat(zone.height).isEqualTo(52.0)
        assertThat(card.regions.minOf { it.y }).isEqualTo(zone.y)
        assertThat(zone.y + zone.height + 28).isAtMost(card.ops.filterIsInstance<CardOp.Text>().single { it.text == "Sortie" }.y)
        assertThat(card.texts()).contains("Story")
        assertThat(layout(input(kind = badge.copy(label = null))).texts()).doesNotContain("Story")
        assertThat(layout(input(kind = badge.copy(icon = false))).regions.single { it.part == CardPartId.KIND }.width).isLessThan(zone.width)
    }
}
