package me.meeshy.sdk.model.contentcard

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import me.meeshy.sdk.testutil.SharedFixtures
import org.junit.Test

/**
 * **La graine du visuel Imager d'une publication sans média rejoue les vecteurs PARTAGÉS** (#21166, #21165) —
 * `packages/shared/fixtures/publication-visual-seed.vectors.json`, générés par la loi TS et rejoués par le web, iOS
 * (`PublicationVisualSeedVectorTests`) et la passerelle : la même publication se peint pareil partout. Les couleurs des
 * quatorze palettes rejouent `publication-visual-palettes.json`, la table que Kotlin recopie sous ce témoin.
 */
class PublicationVisualSeedVectorParityTest {

    private val seedFile: JsonObject = SharedFixtures.root(SEED_FIXTURE)
    private val paletteFile: JsonObject = SharedFixtures.root(PALETTE_FIXTURE)

    private fun strings(key: String): List<String> =
        (seedFile[key] as JsonArray).map { it.jsonPrimitive.content }

    private fun JsonObject.text(key: String): String? = this[key]?.jsonPrimitive?.takeIf { it.isString }?.content

    @Test
    fun `the catalogs are the shared ones, in the same order`() {
        assertThat(PublicationVisualPalette.entries.map { it.wire }).containsExactlyElementsIn(strings("palettes")).inOrder()
        assertThat(PublicationVisualTypeface.entries.map { it.wire }).containsExactlyElementsIn(strings("typefaces")).inOrder()
        assertThat(PublicationVisualTilt.entries.map { it.wire }).containsExactlyElementsIn(strings("tilts")).inOrder()
        assertThat(PublicationVisualAlignment.entries.map { it.wire }).containsExactlyElementsIn(strings("alignments")).inOrder()
        assertThat(PublicationVisualMotif.entries.map { it.wire }).containsExactlyElementsIn(strings("motifs")).inOrder()
        val degrees = seedFile["tiltDegrees"]!!.jsonObject
        PublicationVisualTilt.entries.forEach { tilt ->
            assertWithMessage(tilt.wire).that(tilt.degrees).isEqualTo(degrees[tilt.wire]!!.jsonPrimitive.double)
        }
    }

    @Test
    fun `every shared vector hashes to the unsigned FNV-1a, an empty loop cannot pass`() {
        val vectors = seedFile["vectors"]!!.jsonArray.map { it.jsonObject }
        assertThat(vectors.size).isAtLeast(6)
        assertThat(vectors.map { it["hash"]!!.jsonPrimitive.long }.any { it > Int.MAX_VALUE }).isTrue()
        vectors.forEach { vector ->
            val id = vector.text("id")!!
            assertWithMessage(id).that(PublicationVisualSeed.fnv1a32(id).toLong()).isEqualTo(vector["hash"]!!.jsonPrimitive.long)
        }
    }

    @Test
    fun `every shared vector draws the seed the TypeScript law answers`() {
        seedFile["vectors"]!!.jsonArray.map { it.jsonObject }.forEach { vector ->
            val id = vector.text("id")!!
            val expected = vector["seed"]!!.jsonObject
            val seed = PublicationVisualSeed.of(id)
            assertWithMessage(id).that(
                mapOf(
                    "palette" to seed.palette.wire,
                    "paletteIndex" to seed.paletteIndex.toString(),
                    "typeface" to seed.typeface.wire,
                    "tilt" to seed.tilt.wire,
                    "alignment" to seed.alignment.wire,
                    "motif" to seed.motif.wire,
                ),
            ).isEqualTo(
                mapOf(
                    "palette" to expected.text("palette"),
                    "paletteIndex" to expected["paletteIndex"]!!.jsonPrimitive.content,
                    "typeface" to expected.text("typeface"),
                    "tilt" to expected.text("tilt"),
                    "alignment" to expected.text("alignment"),
                    "motif" to expected.text("motif"),
                ),
            )
        }
    }

    @Test
    fun `the seed is stable across calls and draws no format`() {
        assertThat(PublicationVisualSeed.of("674b1f0e9c3a2d0012ab34cd")).isEqualTo(PublicationVisualSeed.of("674b1f0e9c3a2d0012ab34cd"))
    }

    @Test
    fun `the fourteen palettes carry the shared colors, gradient, glow, ink and accent`() {
        val shared = paletteFile["palettes"]!!.jsonArray.map { it.jsonObject }
        assertThat(PublicationVisualPalettes.all.map { it.id.wire }).containsExactlyElementsIn(shared.map { it.text("id") }).inOrder()
        PublicationVisualPalettes.all.zip(shared).forEach { (kotlin, json) ->
            val stops = json["background"]!!.jsonArray.map { stop ->
                val pair = stop.jsonArray
                PublicationVisualStop(pair[0].jsonPrimitive.double, pair[1].jsonPrimitive.content)
            }
            assertWithMessage(kotlin.id.wire).that(kotlin).isEqualTo(
                PublicationVisualPaletteColors(
                    id = kotlin.id,
                    name = json.text("name")!!,
                    isDark = json.text("scheme") == "dark",
                    background = stops,
                    glow = json.text("glow"),
                    ink = json.text("ink")!!,
                    accent = json.text("accent")!!,
                ),
            )
        }
    }

    @Test
    fun `a seed names its palette colors`() {
        val seed = PublicationVisualSeed.of("674b1f0e9c3a2d0012ab34cd")
        assertThat(PublicationVisualPalettes.of(seed.palette).id).isEqualTo(seed.palette)
    }

    private companion object {
        const val SEED_FIXTURE = "publication-visual-seed.vectors.json"
        const val PALETTE_FIXTURE = "publication-visual-palettes.json"
    }
}
