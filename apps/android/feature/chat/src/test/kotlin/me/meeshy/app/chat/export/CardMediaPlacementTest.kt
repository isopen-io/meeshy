package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import org.junit.Test

/** #18807, #25967 — où et comment les visuels se posent (iOS `MessageCardMediaLayout`, `MessageCardMediaArrangement`), et leur cadrage. */
class CardMediaPlacementTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }

    private fun visual(id: String, aspect: Double? = 1.5, kind: CardMediaKind = CardMediaKind.IMAGE) =
        CardMedia(id, kind, "https://cdn.test/$id", aspect = aspect)

    private fun visuals(count: Int) = (1..count).map { visual("m$it") }

    private fun input(
        media: List<CardMedia> = visuals(1),
        place: CardMediaPlace = CardMediaPlace.ABOVE,
        arrangement: CardMediaArrangement = CardMediaArrangement.MOSAIC,
        featured: String? = null,
        text: String = "Bonjour",
        quote: String? = "Tu viens ?",
        aspect: CardAspect = CardAspect.AUTO,
        link: CardLinkId = CardLinkId.ORBITE,
        framings: Map<String, CardFraming> = emptyMap(),
        backdrop: CardBackdrop? = null,
        header: Boolean = false,
    ) = CardInput(
        quoted = quote?.let { CardPart("Koffi", it) }, reply = CardPart("Awa", text), template = CardTemplates.defaultId.with(link = link), handle = "moi",
        title = "Famille".takeIf { header }, date = "22 décembre".takeIf { header }, aspect = aspect, media = media, mediaPlace = place,
        mediaArrangement = arrangement, featuredMedia = featured, framings = framings, backdrop = backdrop,
    )

    private fun layout(input: CardInput) = CardLayoutEngine.layout(input, measure)
    private fun CardLayout.pictures() = ops.filterIsInstance<CardOp.Picture>()
    private fun CardLayout.region(part: CardPartId) = regions.single { it.part == part }

    @Test
    fun `above, the media stand between the link and the reply`() {
        val layout = layout(input())

        assertThat(layout.regions.map { it.part }).containsExactly(
            CardPartId.QUOTE, CardPartId.QUOTED_AUTHOR, CardPartId.LINK, CardPartId.MEDIA, CardPartId.REPLY, CardPartId.AUTHOR,
        ).inOrder()
        assertThat(layout.region(CardPartId.MEDIA).let { it.y + it.height }).isLessThan(layout.region(CardPartId.REPLY).y)
    }

    @Test
    fun `beside, the media take a column and the reply narrows, the quote keeps its width`() {
        val left = layout(input(place = CardMediaPlace.LEFT))
        val right = layout(input(place = CardMediaPlace.RIGHT))

        assertThat(left.region(CardPartId.MEDIA).x).isEqualTo(96.0)
        assertThat(left.region(CardPartId.MEDIA).width).isEqualTo(373.0)
        assertThat(left.region(CardPartId.REPLY).x).isEqualTo(96.0 + 373 + 40)
        assertThat(left.region(CardPartId.QUOTE).width).isEqualTo(888.0)
        assertThat(right.region(CardPartId.REPLY).x).isEqualTo(96.0)
        assertThat(right.region(CardPartId.MEDIA).let { it.x + it.width }).isEqualTo(984.0)
        assertThat(left.region(CardPartId.MEDIA).y).isEqualTo(left.region(CardPartId.REPLY).y)
    }

    @Test
    fun `as a background one visual covers the card under the veil and leaves the column`() {
        val layout = layout(input(media = visuals(3), place = CardMediaPlace.BACKDROP, featured = "m2"))
        val picture = layout.backdrop.first() as CardOp.Picture

        assertThat(picture.media.id).isEqualTo("m2")
        assertThat(picture.width to picture.height).isEqualTo(layout.width to layout.height)
        assertThat(layout.backdrop[1]).isInstanceOf(CardOp.Panel::class.java)
        assertThat(layout.pictures()).isEmpty()
        assertThat(layout.regions.none { it.part == CardPartId.MEDIA }).isTrue()
    }

    @Test
    fun `a chosen background replaces the visual laid behind`() {
        val chosen = CardMedia(CardBackdrop.MEDIA_ID, CardMediaKind.IMAGE, "content://photo")
        val layout = layout(input(place = CardMediaPlace.BACKDROP, backdrop = CardBackdrop(chosen)))

        assertThat(layout.backdrop.filterIsInstance<CardOp.Picture>().map { it.media.id }).containsExactly(CardBackdrop.MEDIA_ID)
    }

    @Test
    fun `one alone shows the chosen visual, the first by default, and counts no other`() {
        val chosen = layout(input(media = visuals(3), arrangement = CardMediaArrangement.SINGLE, featured = "m3")).pictures().single()
        val first = layout(input(media = visuals(3), arrangement = CardMediaArrangement.SINGLE)).pictures().single()

        assertThat(chosen.media.id).isEqualTo("m3")
        assertThat(chosen.overflow).isEqualTo(0)
        assertThat(first.media.id).isEqualTo("m1")
    }

    @Test
    fun `the arrangements of the feed lay their tiles in the box, and the last one counts the rest`() {
        listOf(CardMediaArrangement.WAVE, CardMediaArrangement.HERO, CardMediaArrangement.SINE).forEach { arrangement ->
            val layout = layout(input(media = visuals(6), arrangement = arrangement))
            val box = layout.region(CardPartId.MEDIA)
            val tiles = layout.pictures()

            assertWithMessage(arrangement.id).that(tiles).hasSize(4)
            assertWithMessage(arrangement.id).that(tiles.last().overflow).isEqualTo(2)
            tiles.forEach { tile ->
                assertWithMessage(arrangement.id).that(tile.x).isAtLeast(box.x)
                assertWithMessage(arrangement.id).that(tile.x + tile.width).isAtMost(box.x + box.width + 1)
                assertWithMessage(arrangement.id).that(tile.y + tile.height).isAtMost(box.y + box.height + 1)
            }
        }
        assertThat(CardMediaArrangement.entries.map { layout(input(media = visuals(4), arrangement = it)).pictures() }.toSet())
            .hasSize(CardMediaArrangement.entries.size)
    }

    @Test
    fun `three visuals fill the mosaic, the last one on its own row`() {
        val tiles = layout(input(media = visuals(3))).pictures()

        assertThat(tiles[0].y).isEqualTo(tiles[1].y)
        assertThat(tiles[2].y).isGreaterThan(tiles[0].y)
        assertThat(tiles[2].width).isEqualTo(888.0)
    }

    @Test
    fun `each visual is painted under its own framing, the hero and the background too`() {
        val framing = CardFraming(2.0, 0.2, 0.8)
        val framed = layout(input(media = visuals(2), framings = mapOf("m2" to framing))).pictures()
        val behind = layout(input(place = CardMediaPlace.BACKDROP, framings = mapOf("m1" to framing))).backdrop.first() as CardOp.Picture
        val hero = layout(input(media = emptyList(), framings = mapOf("h" to framing)).copy(hero = visual("h"))).pictures().single()

        assertThat(framed.map { it.framing }).containsExactly(CardFraming.CENTERED, framing).inOrder()
        assertThat(behind.framing).isEqualTo(framing)
        assertThat(hero.framing).isEqualTo(framing)
    }

    @Test
    fun `the hero of the support has its own touch zone`() {
        val layout = layout(input(media = emptyList()).copy(hero = visual("h")))
        val zone = layout.region(CardPartId.MEDIA)
        val picture = layout.pictures().single()

        assertThat(listOf(zone.x, zone.y, zone.width, zone.height)).containsExactly(picture.x, picture.y, picture.width, picture.height).inOrder()
    }

    @Test
    fun `beside the media a centred model centres the reply in its column and the quote on the card`() {
        val input = input(place = CardMediaPlace.LEFT, link = CardLinkId.SILENCE).copy(decor = CardDecor(alignment = CardDecor.Alignment.CENTER))
        val texts = CardDecorator(input).decorated(layout(input)).ops.filterIsInstance<CardOp.Text>()
        val column = layout(input).region(CardPartId.REPLY)

        assertThat(texts.single { it.text == "Tu viens ?" }.x).isEqualTo(540.0)
        assertThat(texts.single { it.text == "Bonjour" }.x).isEqualTo(column.x + column.width / 2)
    }

    @Test
    fun `nothing leaves the card, whatever the format, the place and the arrangement`() {
        val long = "mot ".repeat(400)
        for (aspect in CardAspect.entries) for (place in CardMediaPlace.entries) for (arrangement in CardMediaArrangement.entries) {
            for (count in listOf(1, 2, 3, 5)) {
                val layout = layout(
                    input(
                        media = visuals(count), place = place, arrangement = arrangement, text = long, quote = long, aspect = aspect,
                        link = CardLinkId.GUILLEMETS, header = true,
                    ),
                )
                val bottom = layout.ops.mapNotNull { op ->
                    when (op) {
                        is CardOp.Text -> op.y + op.font.size * 0.3
                        is CardOp.Picture -> op.y + op.height
                        else -> null
                    }
                }.max()
                assertWithMessage("$aspect · $place · $arrangement · $count").that(bottom).isAtMost(layout.height)
            }
        }
    }
}
