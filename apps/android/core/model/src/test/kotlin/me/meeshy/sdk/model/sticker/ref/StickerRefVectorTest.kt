package me.meeshy.sdk.model.sticker.ref

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.isNullish
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.label
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.list
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.textOrNull
import org.junit.Test

/**
 * #23225 — la référence d'un sticker rejoue À L'IDENTIQUE les vecteurs COMMUNS
 * (`packages/shared/fixtures/sticker-ref/sticker-ref.vectors.json`), écrits à la main et rejoués aussi par
 * le shared (`sticker-ref.ts`) et le SDK iOS (`StickerReference`).
 */
class StickerRefVectorTest {

    private val vectors = StickerRefFixtures.file("packages/shared/fixtures/sticker-ref/sticker-ref.vectors.json")
    private val ranges = vectors.getValue("ranges").jsonObject

    private fun range(key: String) = StickerRefFixtures.ranges(ranges.getValue(key))

    private fun mismatches(key: String, check: (JsonObject) -> Boolean): List<String> =
        vectors.list(key).filterNot(check).map { it.label() }

    @Test
    fun `le fichier est lu en entier, rang 2 du prisme et arabe compris`() {
        assertThat(vectors.list("read").size).isAtLeast(176)
        assertThat(vectors.list("emojiKey").size).isAtLeast(16)
        assertThat(vectors.list("emojiKeyRefused").size).isAtLeast(14)
        assertThat(vectors.list("emojiKeyUnreadable").size).isAtLeast(9)
        assertThat(vectors.list("variant").size).isAtLeast(20)
        assertThat(vectors.list("messageText").size).isAtLeast(40)
        assertThat(vectors.list("fit").size).isAtLeast(31)
        assertThat(vectors.list("match").size).isAtLeast(15)
        assertThat(vectors.list("providerMedia").size).isAtLeast(46)
        assertThat(vectors.list("identity").size).isAtLeast(11)
        val rankTwo = vectors.list("variant").filter { vector ->
            val prism = vector.getValue("prism").jsonArray.map { it.jsonPrimitive.content }
            prism.size > 1 && vector["expected"].textOrNull() == prism[1]
        }
        assertThat(rankTwo).isNotEmpty()
        val arabic = vectors.list("messageText").filter { vector ->
            (vector["expected"] as? JsonObject)?.get("lang").textOrNull() == "ar"
        }
        assertThat(arabic).isNotEmpty()
    }

    @Test
    fun `les bornes sont celles de STICKER_REF_LIMITS`() {
        val mirrored = mapOf(
            "maxRev" to StickerRefLimits.MAX_REV,
            "maxPackSlugLength" to StickerRefLimits.MAX_PACK_SLUG_LENGTH,
            "maxKeyLength" to StickerRefLimits.MAX_KEY_LENGTH,
            "maxAltLength" to StickerRefLimits.MAX_ALT_LENGTH,
            "maxSlots" to StickerRefLimits.MAX_SLOTS,
            "maxSlotNameLength" to StickerRefLimits.MAX_SLOT_NAME_LENGTH,
            "maxSlotTextLength" to StickerRefLimits.MAX_SLOT_TEXT_LENGTH,
            "userIdLength" to StickerRefLimits.USER_ID_LENGTH,
            "maxEmojiCodePoints" to StickerRefLimits.MAX_EMOJI_CODE_POINTS,
            "maxProviderSlugLength" to StickerRefLimits.MAX_PROVIDER_SLUG_LENGTH,
            "maxProviderTitleLength" to StickerRefLimits.MAX_PROVIDER_TITLE_LENGTH,
            "maxProviderEdge" to StickerRefLimits.MAX_PROVIDER_EDGE,
            "maxProviderSourceEdge" to StickerRefLimits.MAX_PROVIDER_SOURCE_EDGE,
        )
        val expected = vectors.getValue("limits").jsonObject.mapValues { it.value.jsonPrimitive.int }
        assertThat(mirrored).isEqualTo(expected)
    }

    @Test
    fun `les plages de points de code sont celles de la loi`() {
        assertThat(EmojiStickerKey.SCALARS).isEqualTo(range("emojiScalars"))
        assertThat(EmojiStickerKey.COMPONENTS).isEqualTo(range("emojiComponents"))
        assertThat(EmojiStickerKey.KEYCAP_BASES).isEqualTo(range("keycapBases"))
        assertThat(EmojiStickerKey.PRESENTATION_SELECTORS).isEqualTo(range("presentationSelectors"))
        assertThat(listOf(StickerTextLaw.FLAG_BASE..StickerTextLaw.FLAG_BASE)).isEqualTo(range("flagBase"))
        assertThat(listOf(StickerTextLaw.FLAG_TAGS)).isEqualTo(range("flagTags"))
        assertThat(listOf(StickerTextLaw.CANCEL_TAG..StickerTextLaw.CANCEL_TAG)).isEqualTo(range("cancelTag"))
        assertThat(StickerTextLaw.FORBIDDEN).isEqualTo(range("textForbidden"))
        assertThat(StickerTextLaw.BLANK).isEqualTo(range("textBlank"))
        assertThat(ProviderMediaTitle.SEPARATORS).isEqualTo(range("titleSeparators"))
        assertThat(StickerTextLaw.SUBDIVISION_FLAGS)
            .isEqualTo(vectors.getValue("subdivisionFlags").jsonArray.map { it.jsonPrimitive.content })
    }

    @Test
    fun `lecture d'une référence reçue, et sa relecture à l'identique`() {
        val wrong = mismatches("read") { vector ->
            val read = StickerRef.read(vector["input"])
            val expected = vector["expected"]
            if (expected.isNullish()) read == null
            else read != null && read.toJson() == expected && StickerRef.read(read.toJson()) == read
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `glyphe et clé d'un emoji, dans les deux sens`() {
        val wrong = mismatches("emojiKey") { vector ->
            val glyph = vector.getValue("glyph").jsonPrimitive.content
            val key = vector.getValue("key").jsonPrimitive.content
            EmojiStickerKey.keyForGlyph(glyph) == key && EmojiStickerKey.glyphForKey(key) == glyph &&
                EmojiStickerRef.ofGlyph(glyph)?.key == key
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `ce qui n'a pas de clé d'emoji, et une clé qui ne désigne aucun glyphe`() {
        val refused = mismatches("emojiKeyRefused") { vector ->
            val glyph = vector.getValue("glyph").jsonPrimitive.content
            EmojiStickerKey.keyForGlyph(glyph) == null && EmojiStickerRef.ofGlyph(glyph) == null
        }
        val unreadable = mismatches("emojiKeyUnreadable") { vector ->
            val key = vector.getValue("key").jsonPrimitive.content
            EmojiStickerKey.glyphForKey(key) == null && EmojiStickerRef.ofKey(key) == null
        }
        assertThat(refused + unreadable).isEmpty()
    }

    @Test
    fun `un point de code seul fait une clé si et seulement s'il est un emoji, sur tout l'Unicode`() {
        val scalars = range("emojiScalars")
        val offenders = (0 until 0x110000).filter { point ->
            (EmojiStickerKey.glyphForKey(point.toString(16)) != null) != scalars.any { point in it }
        }
        assertThat(offenders.map { it.toString(16) }).isEmpty()
    }

    @Test
    fun `un texte refuse exactement les caractères interdits, sur tout le plan de base`() {
        val forbidden = range("textForbidden")
        val blank = range("textBlank")
        val offenders = (0 until 0x10000).filter { point ->
            val char = point.toChar().toString()
            val isForbidden = forbidden.any { point in it }
            val isBlank = blank.any { point in it }
            (StickerRef.read(libraryRef("a$char")) == null) != isForbidden ||
                (StickerRef.read(libraryRef(char)) == null) != (isForbidden || isBlank)
        }
        assertThat(offenders.map { it.toString(16) }).isEmpty()
    }

    @Test
    fun `une balise n'entre dans un texte que dans un drapeau de subdivision dessiné`() {
        val flag = { spec: String ->
            buildString {
                appendCodePoint(StickerTextLaw.FLAG_BASE)
                spec.forEach { appendCodePoint(StickerTextLaw.TAG_OFFSET + it.code) }
                appendCodePoint(StickerTextLaw.CANCEL_TAG)
            }
        }
        val flags = vectors.getValue("subdivisionFlags").jsonArray.map { it.jsonPrimitive.content }
        assertThat(flags.filter { StickerRef.read(libraryRef(flag(it))) == null }).isEmpty()
        assertThat(listOf("ustx", "gbnir", "GBENG", "gben").filter { StickerRef.read(libraryRef(flag(it))) != null }).isEmpty()
    }

    @Test
    fun `la variante servie, par le rang du prisme`() {
        val wrong = mismatches("variant") { vector ->
            val variants = vector.getValue("variants").jsonArray.map { Lang(it.jsonObject.getValue("lang").jsonPrimitive.content) }
            val prism = vector.getValue("prism").jsonArray.map { it.jsonPrimitive.content }
            val served = StickerVariantResolver.variant(variants, prism, vector["senderLang"].textOrNull())
            served?.lang == vector["expected"].textOrNull()
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `le texte recopié dans le message`() {
        val wrong = mismatches("messageText") { vector ->
            val ref = checkNotNull(StickerRef.read(vector["ref"])) { vector.label() }
            val item = (vector["item"] as? JsonObject)?.let { item ->
                StickerTextItem(
                    zones = StickerRefFixtures.zones(item),
                    titles = item.getValue("titles").jsonObject.mapValues { it.value.jsonPrimitive.content },
                )
            }
            val text = ref.messageText(item, vector["description"].textOrNull(), vector.getValue("senderLang").jsonPrimitive.content)
            val expected = (vector["expected"] as? JsonObject)?.let {
                StickerMessageText(it.getValue("text").jsonPrimitive.content, it["lang"].textOrNull())
            }
            text == expected
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `à l'envoi, la référence loge dans son item`() {
        val wrong = mismatches("fit") { vector ->
            val ref = StickerRef.read(vector["ref"]) as? PackStickerRef ?: return@mismatches false
            val zones = StickerRefFixtures.zones(vector["item"] as? JsonObject)
            val expected = vector.getValue("expected").jsonPrimitive.boolean
            ref.fits(zones) == expected && (!expected || ref.matches(zones))
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `la référence se lit contre son item`() {
        val wrong = mismatches("match") { vector ->
            val ref = StickerRef.read(vector["ref"]) as? PackStickerRef ?: return@mismatches false
            ref.matches(StickerRefFixtures.zones(vector["item"] as? JsonObject)) == vector.getValue("expected").jsonPrimitive.boolean
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `ce qui part d'un média de fournisseur`() {
        val wrong = mismatches("providerMedia") { vector ->
            val source = vector.getValue("source").jsonObject
            val built = ProviderMediaRef.fromSource(
                ProviderMediaSource(
                    provider = source.getValue("provider").jsonPrimitive.content,
                    media = source.getValue("media").jsonPrimitive.content,
                    slug = source.getValue("slug").jsonPrimitive.content,
                    title = source["title"].textOrNull(),
                    width = source.getValue("width").jsonPrimitive.int,
                    height = source.getValue("height").jsonPrimitive.int,
                ),
            )
            val expected = vector["expected"]
            if (expected.isNullish()) built == null
            else built?.toJson() == expected && StickerRef.read(expected) == built
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `l'identité stable d'un item`() {
        val wrong = mismatches("identity") { vector ->
            StickerRef.read(vector["ref"])?.identity == vector.getValue("expected").jsonPrimitive.content
        }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `la lecture ne garde aucun champ hors du contrat`() {
        val forged = JsonObject(
            mapOf(
                "kind" to JsonPrimitive("pack"), "pack" to JsonPrimitive("mee"), "rev" to JsonPrimitive(2),
                "key" to JsonPrimitive("instant-soleil"), "alt" to JsonPrimitive("☀️"),
                "sha256" to JsonPrimitive("f".repeat(64)), "url" to JsonPrimitive("https://x"),
                "slots" to JsonObject(mapOf("temp" to JsonPrimitive("31°"))),
            ),
        )
        assertThat(StickerRef.read(forged)?.toJson()?.keys).containsExactly("kind", "pack", "rev", "key", "alt", "slots")
        assertThat(StickerRef.read(JsonArray(emptyList()))).isNull()
        assertThat(StickerRef.read(JsonNull)).isNull()
        assertThat(StickerRef.read(null)).isNull()
    }

    private data class Lang(override val lang: String) : StickerLanguageVariant

    private fun libraryRef(alt: String): JsonElement = JsonObject(
        mapOf("kind" to JsonPrimitive("user"), "id" to JsonPrimitive("0f1e2d3c4b5a69788796a5b4c3d2e1f0"), "alt" to JsonPrimitive(alt)),
    )
}
