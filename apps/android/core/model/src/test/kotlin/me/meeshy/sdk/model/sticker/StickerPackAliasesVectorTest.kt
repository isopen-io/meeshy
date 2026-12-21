package me.meeshy.sdk.model.sticker

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/**
 * #23999 — Android résout un ancien id de pack ou de sticker EXACTEMENT comme les vecteurs communs
 * (`packages/shared/fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json`), que rejouent aussi la
 * passerelle, le web et le SDK iOS.
 */
class StickerPackAliasesVectorTest {

    private fun repositoryFile(path: String): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        error("$path introuvable depuis ${File(".").absolutePath}")
    }

    private val vectors = Json.parseToJsonElement(
        repositoryFile("packages/shared/fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json").readText(),
    ).jsonObject

    private val table = checkNotNull(StickerPackAliases.parse(vectors.getValue("table")))

    private fun JsonObject.address(): Pair<String, String>? =
        if (this.isEmpty()) null else getValue("pack").jsonPrimitive.content to getValue("key").jsonPrimitive.content

    @Test
    fun `chaque identité se résout comme le résolveur TS`() {
        val wrong = vectors.getValue("identities").jsonArray.map { it.jsonObject }.filter { vector ->
            val expected = vector.getValue("expected").let { if (it is JsonNull) null else it.jsonObject.address() }
            table.resolve(vector.getValue("input").jsonPrimitive.content) != expected
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `chaque pack rend ses successeurs comme le résolveur TS`() {
        vectors.getValue("packs").jsonArray.map { it.jsonObject }.forEach { vector ->
            val expected = vector.getValue("expected").jsonArray.map { it.jsonPrimitive.content }
            assertThat(table.successorsOf(vector.getValue("slug").jsonPrimitive.content)).isEqualTo(expected)
        }
    }

    @Test
    fun `l'identifiant createur pack cle se lit comme le lecteur TS`() {
        vectors.getValue("canonical").jsonArray.map { it.jsonObject }.forEach { vector ->
            val expected = vector.getValue("expected").let { value ->
                if (value is JsonNull) null else value.jsonObject.let { Triple(it.text("publisher"), it.text("pack"), it.text("key")) }
            }
            val read = StickerCanonicalId.parse(vector.getValue("input").jsonPrimitive.content)?.let { Triple(it.publisher, it.pack, it.key) }
            assertThat(read).isEqualTo(expected)
        }
    }

    @Test
    fun `une table qui n'a pas la forme ne se lit pas`() {
        assertThat(StickerPackAliases.parse(JsonNull)).isNull()
        assertThat(StickerPackAliases.parse(Json.parseToJsonElement("""{"version":2,"publisher":"meeshy","packs":{},"items":{}}"""))).isNull()
    }

    @Test
    fun `la table du dépôt traduit chaque ancien pack du catalogue`() {
        val repository = checkNotNull(
            StickerPackAliases.parse(Json.parseToJsonElement(repositoryFile("packages/shared/design/sticker-packs/aliases.json").readText())),
        )
        assertThat(repository.successorsOf("mee")).containsExactly("mee-emotions", "mee-moments").inOrder()
        assertThat(repository.resolve("mee.mee-coucou")).isEqualTo("mee-emotions" to "coucou")
        assertThat(repository.resolve("meeshy-fait-main/combo-fiche-0")).isEqualTo("humour" to "combo-fiche-0")
    }

    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
}
