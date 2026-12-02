package me.meeshy.sdk.model.contentcard

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.testutil.SharedFixtures
import org.junit.Test

/**
 * **L'accent posé sur un média rejoue les vecteurs PARTAGÉS** (#21166, #21165) —
 * `packages/shared/fixtures/accent-on-media.vectors.json`, générés par `accentOnMedia` (shared) et rejoués par iOS
 * (`AccentOnMediaVectorTests`) : le liseré d'un j'aime, d'un favori ou d'une vue déjà faits tient 3:1 contre le blanc
 * de la face, avec la même teinte sur les trois plateformes.
 */
class AccentOnMediaVectorParityTest {

    private val file = SharedFixtures.root(FIXTURE)

    @Test
    fun `the constants are the shared ones`() {
        assertThat(AccentOnMedia.MIN_CONTRAST).isEqualTo(file["minContrast"]!!.jsonPrimitive.double)
        assertThat(AccentOnMedia.STEP).isEqualTo(file["step"]!!.jsonPrimitive.double)
    }

    @Test
    fun `every shared vector is what the Kotlin law answers, an empty loop cannot pass`() {
        val vectors = file["vectors"]!!.jsonArray.map { it.jsonObject }
        assertThat(vectors.size).isAtLeast(14)
        vectors.forEach { vector ->
            val input = vector["input"]!!.jsonPrimitive.content
            assertWithMessage(input).that(AccentOnMedia.hex(input)).isEqualTo(vector["output"]!!.jsonPrimitive.content)
        }
    }

    @Test
    fun `an input that is not a colour gives black`() {
        assertThat(AccentOnMedia.hex("not a colour")).isEqualTo("#000000")
        assertThat(AccentOnMedia.hex("#12345")).isEqualTo("#000000")
    }

    private companion object {
        const val FIXTURE = "accent-on-media.vectors.json"
    }
}
