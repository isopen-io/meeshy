package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardLinkPlace
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.ImagerLink
import org.junit.Test

/**
 * #25964 — un lien peint à part (`docs/product/imager-vue-finale.md` § 4) : pastille, carte, bannière ou fond, dans la colonne
 * de la réponse, à 28 du texte, dans les deux sens de lecture ; il ne pousse jamais le texte hors de la carte.
 */
class CardWebLinkTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }
    private val cover = CardMedia("cover", CardMediaKind.IMAGE, "https://lemonde.fr/i.jpg")
    private val photo = CardMedia("photo", CardMediaKind.IMAGE, "https://cdn.test/p.jpg", aspect = 1.5)

    private fun link(
        form: CardLinkForm = CardLinkForm.CARD,
        place: CardLinkPlace = CardLinkPlace.BELOW,
        preview: CardLinkPreview? = CardLinkPreview("Le titre de l’article", "Un résumé court.", cover),
    ) = CardWebLink(form, place, requireNotNull(ImagerLink.of("https://www.lemonde.fr/article/42?utm=x")), preview)

    private fun input(
        webLink: CardWebLink? = link(),
        text: String = "À lire absolument",
        quote: String? = null,
        media: List<CardMedia> = emptyList(),
        place: CardMediaPlace = CardMediaPlace.ABOVE,
        aspect: CardAspect = CardAspect.AUTO,
        template: CardTemplateId = CardTemplates.defaultId,
        decor: CardDecor = CardDecor.NONE,
        backdrop: CardBackdrop? = null,
        authors: Boolean = true,
        header: Boolean = false,
    ) = CardInput(
        quoted = quote?.let { CardPart(if (authors) "Awa" else "", it) },
        reply = CardPart(if (authors) "Jacques" else "", text),
        template = template,
        handle = "moi",
        title = "La conversation".takeIf { header },
        date = "22 décembre".takeIf { header },
        aspect = aspect,
        media = media,
        mediaPlace = place,
        webLink = webLink,
        decor = decor,
        backdrop = backdrop,
    )

    private fun layout(input: CardInput) = CardDecorator(input).decorated(CardLayoutEngine.layout(input, measure))

    private fun CardLayout.zone() = regions.singleOrNull { it.part == CardPartId.WEB_LINK }
    private fun CardLayout.texts() = ops.filterIsInstance<CardOp.Text>()
    private fun CardLayout.text(value: String) = texts().single { it.text == value }
    private fun CardLayout.pictures() = ops.filterIsInstance<CardOp.Picture>()

    @Test
    fun `a card without a link has no link zone`() {
        assertThat(layout(input(webLink = null)).zone()).isNull()
    }

    @Test
    fun `the card is 184 tall on the width of the reply, at 28 from the text, below it or above it`() {
        val below = layout(input())
        val zone = requireNotNull(below.zone())
        assertThat(zone.x).isEqualTo(96.0)
        assertThat(zone.width).isEqualTo(888.0)
        assertThat(zone.height).isEqualTo(184.0)
        assertThat(zone.y).isGreaterThan(below.text("À lire absolument").y)

        val above = layout(input(webLink = link(place = CardLinkPlace.ABOVE)))
        assertThat(above.text("À lire absolument").y).isGreaterThan(requireNotNull(above.zone()).y + 184)
    }

    @Test
    fun `the link stands at 28 from the words of the reply`() {
        val layout = layout(input())
        val words = layout.text("À lire absolument")
        val lineBottom = words.y - cardRound(words.font.size) + cardRound(words.font.size * CardMetrics.REPLY_LEADING)

        assertThat(requireNotNull(layout.zone()).y - lineBottom).isWithin(1.0).of(28.0)
    }

    @Test
    fun `the card shows its image at the start, the title, the summary and the host`() {
        val layout = layout(input())
        val zone = requireNotNull(layout.zone())
        val image = layout.pictures().single()

        assertThat(image.media).isEqualTo(cover)
        assertThat(listOf(image.x, image.y, image.width, image.height)).containsExactly(zone.x, zone.y, 184.0, 184.0).inOrder()
        assertThat(image.corners).isEqualTo(CardCorners(32.0, 0.0, 0.0, 32.0))
        assertThat(layout.text("Le titre de l’article").x).isEqualTo(zone.x + 184 + 28)
        assertThat(layout.texts().map { it.text }).containsAtLeast("Un résumé court.", "lemonde.fr")
    }

    @Test
    fun `without an image a monogram takes the place of the visual`() {
        val layout = layout(input(webLink = link(preview = CardLinkPreview("Le titre", null, null))))
        val monogram = layout.text("L")

        assertThat(layout.pictures()).isEmpty()
        assertThat(monogram.align).isEqualTo(CardAlignment.CENTER)
        assertThat(monogram.x).isEqualTo(requireNotNull(layout.zone()).x + 92)
    }

    @Test
    fun `without a preview the host is the title and is not repeated`() {
        val texts = layout(input(webLink = link(preview = null))).texts().map { it.text }

        assertThat(texts.count { it == "lemonde.fr" }).isEqualTo(1)
        assertThat(texts).contains("lemonde.fr/article/42")
    }

    @Test
    fun `the chip holds on one line, as narrow as it can, never wider than the reply`() {
        val short = requireNotNull(layout(input(webLink = link(form = CardLinkForm.CHIP))).zone())
        val long = layout(input(webLink = link(form = CardLinkForm.CHIP, preview = CardLinkPreview("Un titre ".repeat(40), null, null))))

        assertThat(short.height).isEqualTo(76.0)
        assertThat(short.width).isLessThan(888.0)
        assertThat(requireNotNull(long.zone()).width).isAtMost(888.0)
        assertThat(long.texts().any { it.text.startsWith("Un titre") && it.text.endsWith("…") }).isTrue()
        assertThat(long.ops.filterIsInstance<CardOp.Chain>()).hasSize(1)
    }

    @Test
    fun `the banner opens on its image, then the host, the title and the summary`() {
        val layout = layout(input(webLink = link(form = CardLinkForm.BANNER)))
        val zone = requireNotNull(layout.zone())
        val image = layout.pictures().single()

        assertThat(listOf(image.x, image.y, image.width, image.height)).containsExactly(zone.x, zone.y, 888.0, 466.0).inOrder()
        assertThat(image.corners).isEqualTo(CardCorners(32.0, 32.0, 0.0, 0.0))
        val lines = listOf("lemonde.fr", "Le titre de l’article", "Un résumé court.").map { layout.text(it).y }
        assertThat(lines).isInStrictOrder()
        assertThat(lines.first()).isGreaterThan(image.y + image.height)
    }

    @Test
    fun `behind the card the image covers it under the veil and the chip stays in the column`() {
        val layout = layout(input(webLink = link(form = CardLinkForm.BACKDROP)))
        val picture = layout.backdrop.first() as CardOp.Picture

        assertThat(picture.media.id).isEqualTo("cover")
        assertThat(picture.height).isEqualTo(layout.height)
        assertThat((layout.backdrop[1] as CardOp.Panel).color.alpha).isWithin(1e-9).of(0.6)
        assertThat(requireNotNull(layout.zone()).height).isEqualTo(76.0)
        assertThat(layout.pictures()).isEmpty()
    }

    @Test
    fun `a chosen backdrop wins over the image of the link`() {
        val chosen = CardMedia(CardBackdrop.MEDIA_ID, CardMediaKind.IMAGE, "content://photo")
        val layout = layout(input(webLink = link(form = CardLinkForm.BACKDROP), backdrop = CardBackdrop(chosen, 0.4)))

        assertThat(layout.backdrop.filterIsInstance<CardOp.Picture>().map { it.media.id }).containsExactly(CardBackdrop.MEDIA_ID)
    }

    @Test
    fun `the media stay outside, above a link laid above and below a link laid below`() {
        val above = layout(input(webLink = link(place = CardLinkPlace.ABOVE), media = listOf(photo)))
        assertThat(above.regions.single { it.part == CardPartId.MEDIA }.y).isLessThan(requireNotNull(above.zone()).y)

        val below = layout(input(media = listOf(photo), place = CardMediaPlace.BELOW))
        assertThat(below.regions.single { it.part == CardPartId.MEDIA }.y).isGreaterThan(requireNotNull(below.zone()).y)
    }

    @Test
    fun `beside a column of media the link takes the width of the narrowed reply`() {
        val layout = layout(input(media = listOf(photo), place = CardMediaPlace.LEFT))
        val media = layout.regions.single { it.part == CardPartId.MEDIA }
        val zone = requireNotNull(layout.zone())

        assertThat(zone.x).isAtLeast(media.x + media.width)
        assertThat(zone.x + zone.width).isAtMost(984.0)
    }

    @Test
    fun `in arabic everything turns around`() {
        val layout = layout(input(text = "اقرأ هذا", webLink = link(preview = CardLinkPreview("عنوان المقال", null, cover))))
        val zone = requireNotNull(layout.zone())
        val image = layout.pictures().single()
        val title = layout.text("عنوان المقال")

        assertThat(image.x).isEqualTo(zone.x + zone.width - 184)
        assertThat(image.corners).isEqualTo(CardCorners(0.0, 32.0, 32.0, 0.0))
        assertThat(title.align).isEqualTo(CardAlignment.RIGHT)
        assertThat(title.x).isEqualTo(zone.x + zone.width - 184 - 28)

        val chip = layout(input(text = "اقرأ هذا", webLink = link(form = CardLinkForm.CHIP)))
        assertThat(requireNotNull(chip.zone()).let { it.x + it.width }).isEqualTo(984.0)
        assertThat(chip.ops.filterIsInstance<CardOp.Chain>().single().x).isGreaterThan(chip.text("Le titre de l’article").x)
    }

    @Test
    fun `a card made of the link alone is painted, and its reply still opens`() {
        val layout = layout(input(text = "", authors = false))

        assertThat(requireNotNull(layout.zone()).height).isEqualTo(184.0)
        assertThat(layout.regions.filter { it.part == CardPartId.REPLY }).hasSize(1)
    }

    @Test
    fun `a centred model centres the chip and leaves the text of the card at the start`() {
        val centred = CardDecor(alignment = CardDecor.Alignment.CENTER)
        val chip = requireNotNull(layout(input(decor = centred, webLink = link(form = CardLinkForm.CHIP))).zone())
        val card = layout(input(decor = centred))
        val title = card.text("Le titre de l’article")

        assertThat(chip.x + chip.width / 2).isWithin(1.0).of(540.0)
        assertThat(title.align).isEqualTo(CardAlignment.LEFT)
        assertThat(title.x).isEqualTo(requireNotNull(card.zone()).x + 184 + 28)
        assertThat(card.text("À lire absolument").align).isEqualTo(CardAlignment.CENTER)
    }

    @Test
    fun `in bubbles the link lives in the bubble of the reply`() {
        val layout = layout(input(quote = "Tu viens ?", template = CardTemplates.defaultId.with(link = CardLinkId.BULLES)))
        val zone = requireNotNull(layout.zone())
        val bubble = layout.ops.filterIsInstance<CardOp.Panel>().filter { it.radius == CardMetrics.BUBBLE_RADIUS }.last()

        assertThat(zone.x).isAtLeast(bubble.x + CardMetrics.BUBBLE_PAD_X)
        assertThat(zone.x + zone.width).isAtMost(bubble.x + bubble.width - CardMetrics.BUBBLE_PAD_X)
        assertThat(zone.y + zone.height).isAtMost(bubble.y + bubble.height - CardMetrics.BUBBLE_PAD_Y)
    }

    @Test
    fun `quote, media, long text and link hold on every format in every form`() {
        val long = "Un texte qui s’étire sur plusieurs lignes pour remplir la carte. ".repeat(12)
        val forms = CardLinkForm.entries - CardLinkForm.TEXT
        val places = CardMediaPlace.entries
        CardAspect.entries.forEach { aspect ->
            forms.forEach { form ->
                places.forEach { place ->
                    CardLinkId.entries.forEach { connector ->
                        val layout = layout(
                            input(
                                webLink = link(form), text = long, quote = long, media = listOf(photo), place = place, aspect = aspect, header = true,
                                template = CardTemplates.defaultId.with(link = connector),
                            ),
                        )
                        val spans = layout.ops.mapNotNull { it.extent() }
                        val where = "$aspect · $form · $place · $connector"
                        assertWithMessage(where).that(layout.zone()).isNotNull()
                        assertWithMessage(where).that(spans.minOf { it.start }).isAtLeast(0.0)
                        assertWithMessage(where).that(spans.maxOf { it.endInclusive }).isAtMost(layout.height)
                    }
                }
            }
        }
    }

    @Test
    fun `the comment of a post keeps its hero, its words and its link on every format`() {
        val long = "Un commentaire qui s’étire sur plusieurs lignes. ".repeat(12)
        for (aspect in CardAspect.entries) for (form in CardLinkForm.entries - CardLinkForm.TEXT) for (connector in CardLinkId.entries) {
            val input = input(
                webLink = link(form), text = long, quote = long, aspect = aspect, header = true, template = CardTemplates.defaultId.with(link = connector),
            ).copy(hero = photo.copy(id = "hero", aspect = 0.8))
            val layout = layout(input)
            val where = "$aspect · $form · $connector"
            assertWithMessage(where).that(layout.pictures().map { it.media.id }).contains("hero")
            assertWithMessage(where).that(layout.ops.mapNotNull { it.extent() }.maxOf { it.endInclusive }).isAtMost(layout.height)
        }
    }

    private fun CardOp.extent(): ClosedFloatingPointRange<Double>? = when (this) {
        is CardOp.Text -> (y - font.size)..(y + font.size * 0.3)
        is CardOp.Bar -> y..(y + height)
        is CardOp.Panel -> y..(y + height)
        is CardOp.Picture -> y..(y + height)
        else -> verticalSpan()
    }
}
