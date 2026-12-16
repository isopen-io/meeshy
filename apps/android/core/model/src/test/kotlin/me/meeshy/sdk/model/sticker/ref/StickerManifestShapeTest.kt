package me.meeshy.sdk.model.sticker.ref

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Test

/**
 * #23225 — ce que les vecteurs communs ne peuvent pas dire, parce que leur rejeu compare un refus de FORME sans
 * ordre : la forme dit ses problèmes dans l'ordre où zod les dit (relecture adversariale du lot). Les attendus sont
 * ceux que `readStickerPackRevision` rend sous bun.
 */
class StickerManifestShapeTest {

    private val base = StickerRefFixtures.file("packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json")
        .getValue("base").jsonObject

    private fun with(key: String, json: String): JsonElement = JsonObject(base + (key to Json.parseToJsonElement(json)))

    private fun paths(input: JsonElement): List<String> = StickerPackRevision.read(input).problems.map { it.path }

    @Test
    fun `une carte de langue dit ses problèmes dans l'ordre du manifeste, pas dans l'ordre alphabétique`() {
        assertThat(paths(with("names", """{"en":1,"de":1,"fr":{"name":"N","description":"D"}}""")))
            .containsExactly("names.en", "names.de").inOrder()
        assertThat(paths(with("names", """{"zz":1,"en":1,"fr":{"name":"N","description":"D"}}""")))
            .containsExactly("names.zz", "names.en").inOrder()
    }

    @Test
    fun `une clé entière passe devant les autres, comme dans un objet JavaScript`() {
        assertThat(paths(with("names", """{"zz":1,"7":1,"1":1,"fr":{"name":"N","description":"D"}}""")))
            .containsExactly("names.1", "names.7", "names.zz").inOrder()
    }

    @Test
    fun `le champ length d'un objet se convertit comme JavaScript le convertit`() {
        val twice = listOf("items", "items")
        listOf("null", "false", "true", "[]", "[5000]", "\"5000\"", "\" 5000 \"", "\"\"", "\"0x1000\"").forEach { length ->
            assertThat(paths(with("items", """{"length":$length}"""))).isEqualTo(twice)
        }
        assertThat(paths(with("items", """{"length":{}}"""))).isEqualTo(listOf("items", "items", "items"))
        assertThat(paths(with("items", """{"length":"abc"}"""))).isEqualTo(listOf("items", "items", "items"))
        assertThat(paths(with("items", """{"length":[1,2]}"""))).isEqualTo(listOf("items", "items", "items"))
        assertThat(paths(with("items", """{"length":5}"""))).isEqualTo(listOf("items"))
        assertThat(paths(with("items", """{"length":"0x10"}"""))).isEqualTo(listOf("items"))
        assertThat(paths(with("items", """{"other":5}"""))).isEqualTo(listOf("items"))
    }
}
