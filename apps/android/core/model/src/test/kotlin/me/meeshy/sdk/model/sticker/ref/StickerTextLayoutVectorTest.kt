package me.meeshy.sdk.model.sticker.ref

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.label
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.list
import org.junit.Test

/**
 * #23225 — la mise en page d'une zone de texte rejoue À L'IDENTIQUE les vecteurs COMMUNS
 * (`packages/shared/fixtures/sticker-text-layout/sticker-text-layout.vectors.json`, dont le README écrit la
 * définition), comme `layoutStickerText` du shared et `StickerTextLayout` du SDK iOS.
 */
class StickerTextLayoutVectorTest {

    private val vectors = StickerRefFixtures.file("packages/shared/fixtures/sticker-text-layout/sticker-text-layout.vectors.json")
    private val constants = vectors.getValue("constants").jsonObject

    private fun chars(key: String): Set<Int> =
        constants.getValue(key).jsonArray.flatMap { it.jsonPrimitive.content.codePoints().toArray().toList() }.toSet()

    @Test
    fun `le fichier est lu en entier`() {
        val layouts = vectors.list("layouts")
        assertThat(layouts.size).isAtLeast(65)
        assertThat(vectors.list("clusters").size).isAtLeast(19)
        assertThat(vectors.list("directions").size).isAtLeast(32)
        assertThat(layouts.any { it.getValue("expected").jsonObject.getValue("direction").jsonPrimitive.content == "rtl" }).isTrue()
        assertThat(layouts.any { it.getValue("expected").jsonObject.getValue("truncated").jsonPrimitive.boolean }).isTrue()
    }

    @Test
    fun `les mesures sont celles de la loi`() {
        assertThat(StickerTextMetrics.LINE_HEIGHT).isEqualTo(constants.getValue("lineHeight").jsonPrimitive.double)
        assertThat(StickerTextMetrics.ELLIPSIS).isEqualTo(constants.getValue("ellipsis").jsonPrimitive.content)
        val weights = StickerTextWeight.entries.associate { it.wire to it.factor }
        assertThat(weights).isEqualTo(constants.getValue("weights").jsonObject.mapValues { it.value.jsonPrimitive.double })
        val advances = constants.getValue("advances").jsonObject.mapValues { it.value.jsonPrimitive.double }
        assertThat(StickerTextMetrics.advance(' '.code)).isEqualTo(advances["space"])
        assertThat(StickerTextMetrics.advance('i'.code)).isEqualTo(advances["narrow"])
        assertThat(StickerTextMetrics.advance('M'.code)).isEqualTo(advances["wide"])
        assertThat(StickerTextMetrics.advance(0x2E80)).isEqualTo(advances["fullWidth"])
        assertThat(StickerTextMetrics.advance('A'.code)).isEqualTo(advances["capital"])
        assertThat(StickerTextMetrics.advance('a'.code)).isEqualTo(advances["other"])
        assertThat(StickerTextMetrics.FULL_WIDTH_FROM).isEqualTo(constants.getValue("fullWidthFrom").jsonPrimitive.content.toInt(16))
        assertThat(StickerTextMetrics.NARROW).isEqualTo(chars("narrow"))
        assertThat(StickerTextMetrics.WIDE).isEqualTo(chars("wide"))
    }

    @Test
    fun `les espaces, les grappes, les idéogrammes et le sens lisent les tables de la loi`() {
        assertThat(StickerTextMetrics.SPACES).isEqualTo(StickerRefFixtures.points(constants.getValue("spaces")))
        assertThat(StickerTextMetrics.CLUSTER_EXTENDERS).isEqualTo(StickerRefFixtures.ranges(constants.getValue("clusterExtenders")))
        assertThat(StickerTextMetrics.CLUSTER_JOINERS).isEqualTo(StickerRefFixtures.ranges(constants.getValue("clusterJoiners")))
        assertThat(StickerTextMetrics.IDEOGRAPHIC).isEqualTo(StickerRefFixtures.ranges(constants.getValue("ideographic")))
        assertThat(StickerTextMetrics.RTL_RANGES).isEqualTo(StickerRefFixtures.ranges(constants.getValue("rtlRanges")))
        val marks = constants.getValue("directionMarks").jsonObject
        assertThat(StickerTextMetrics.LTR_MARKS).isEqualTo(StickerRefFixtures.points(marks.getValue("ltr")))
        assertThat(StickerTextMetrics.RTL_MARKS).isEqualTo(StickerRefFixtures.points(marks.getValue("rtl")))
        val isolates = constants.getValue("isolates").jsonObject
        assertThat(StickerTextMetrics.ISOLATE_OPENERS).isEqualTo(StickerRefFixtures.points(isolates.getValue("open")))
        assertThat(StickerTextMetrics.ISOLATE_CLOSER).isEqualTo(isolates.getValue("close").jsonPrimitive.content.toInt(16))
    }

    @Test
    fun `les polices de zone sont la table des vecteurs`() {
        val expected = constants.getValue("zoneFonts").jsonObject.mapValues { (_, value) ->
            val font = value.jsonObject
            val a = font.getValue("advances").jsonObject.mapValues { it.value.jsonPrimitive.double }
            StickerZoneFont(
                file = font.getValue("file").jsonPrimitive.content,
                weight = font["weight"].let { if (it == null || it is JsonNull) null else it.jsonPrimitive.doubleOrNull },
                advances = StickerZoneFontAdvances(a.getValue("space"), a.getValue("narrow"), a.getValue("wide"), a.getValue("capital"), a.getValue("small"), a.getValue("symbol")),
            )
        }
        assertThat(StickerZoneFonts.TABLE).isEqualTo(expected)
    }

    @Test
    fun `la classe et la chasse de chaque point de code jusqu'aux pleins carrés, dans chaque police de zone`() {
        val wide = chars("zoneFontWide")
        val capitals = StickerRefFixtures.ranges(constants.getValue("zoneFontCapitals"))
        val smalls = StickerRefFixtures.ranges(constants.getValue("zoneFontSmalls"))
        val symbols = StickerRefFixtures.ranges(constants.getValue("zoneFontSymbols"))
        val expectedClass = { code: Int ->
            when {
                code == 0x20 -> StickerZoneGlyphClass.SPACE
                code in StickerTextMetrics.NARROW -> StickerZoneGlyphClass.NARROW
                code in StickerTextMetrics.WIDE || code in wide -> StickerZoneGlyphClass.WIDE
                capitals.any { code in it } -> StickerZoneGlyphClass.CAPITAL
                smalls.any { code in it } -> StickerZoneGlyphClass.SMALL
                symbols.any { code in it } -> StickerZoneGlyphClass.SYMBOL
                else -> null
            }
        }
        val points = (0..0x2E80).filter { it !in 0xD800..0xDFFF }
        assertThat(points.filter { StickerTextMetrics.zoneGlyphClass(it) != expectedClass(it) }).isEmpty()
        StickerZoneFonts.TABLE.forEach { (id, font) ->
            val wrong = points.filter { code ->
                val expected = expectedClass(code)?.let(font.advances::advance) ?: StickerTextMetrics.advance(code)
                StickerTextMetrics.advance(code, id) != expected
            }
            assertThat(wrong).isEmpty()
        }
        assertThat(StickerTextMetrics.advance('i'.code, "comic-sans")).isEqualTo(StickerTextMetrics.advance('i'.code))
    }

    @Test
    fun `mise en page d'un texte dans sa zone, et ce qui loge sans être coupé`() {
        val wrong = vectors.list("layouts").filterNot { vector ->
            val zone = StickerRefFixtures.zone(vector.getValue("zone").jsonObject)
            val text = vector.getValue("text").jsonPrimitive.content
            val expected = layout(vector.getValue("expected").jsonObject)
            StickerTextLayout.layout(text, zone) == expected &&
                StickerTextLayout.fit(text, zone) == (if (expected.truncated) null else expected)
        }.map { it.label() }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `les grappes d'un texte`() {
        val wrong = vectors.list("clusters").filterNot { vector ->
            StickerTextMetrics.clusters(vector.getValue("text").jsonPrimitive.content) ==
                vector.getValue("expected").jsonArray.map { it.jsonPrimitive.content }
        }.map { it.label() }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `le sens d'un texte`() {
        val wrong = vectors.list("directions").filterNot { vector ->
            StickerTextMetrics.direction(vector.getValue("text").jsonPrimitive.content).wire ==
                vector.getValue("expected").jsonPrimitive.content
        }.map { it.label() }
        assertThat(wrong).isEmpty()
    }

    private fun layout(value: JsonObject) = StickerTextLayout(
        fontSize = value.getValue("fontSize").jsonPrimitive.int,
        lines = value.getValue("lines").jsonArray.map { it.jsonPrimitive.content },
        truncated = value.getValue("truncated").jsonPrimitive.boolean,
        direction = StickerTextDirection.of(value.getValue("direction").jsonPrimitive.content) ?: StickerTextDirection.LTR,
    )
}
