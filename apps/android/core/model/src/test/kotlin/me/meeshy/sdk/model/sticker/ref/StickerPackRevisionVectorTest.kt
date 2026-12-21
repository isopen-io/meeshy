package me.meeshy.sdk.model.sticker.ref

import com.google.common.truth.Truth.assertThat
import java.io.File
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
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.label
import me.meeshy.sdk.model.sticker.ref.StickerRefFixtures.list
import org.junit.Test

/**
 * #23225 — le manifeste d'une version de pack rejoue À L'IDENTIQUE les vecteurs COMMUNS
 * (`packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json`), rejoués aussi par le
 * shared (`readStickerPackRevision`) et le SDK iOS (`StickerPackRevision.read`) : la même copie, ou les mêmes
 * problèmes.
 */
class StickerPackRevisionVectorTest {

    private val vectors = StickerRefFixtures.file(PATH)
    private val base: JsonElement = vectors.getValue("base")
    private val limits = vectors.getValue("limits").jsonObject.mapValues { it.value.jsonPrimitive.int }

    @Test
    fun `le fichier est lu en entier, dont un manifeste nul`() {
        assertThat(vectors.list("read").size).isAtLeast(197)
        assertThat(vectors.list("order").size).isAtLeast(21)
        assertThat(vectors.list("assetPath").size).isAtLeast(2)
        assertThat(vectors.list("read").filter { it.containsKey("input") && it["input"] is JsonNull }).isNotEmpty()
    }

    @Test
    fun `les plafonds sont ceux de STICKER_PACK_REVISION_LIMITS`() {
        val l = StickerPackRevisionLimits
        val mirrored = mapOf(
            "maxRev" to l.MAX_REV, "maxPackSlugLength" to l.MAX_PACK_SLUG_LENGTH,
            "maxPublisherSlugLength" to l.MAX_PUBLISHER_SLUG_LENGTH, "maxPublisherNameLength" to l.MAX_PUBLISHER_NAME_LENGTH,
            "maxNameLength" to l.MAX_NAME_LENGTH, "maxDescriptionLength" to l.MAX_DESCRIPTION_LENGTH, "maxPrice" to l.MAX_PRICE,
            "maxCategories" to l.MAX_CATEGORIES, "maxCategoryKeyLength" to l.MAX_CATEGORY_KEY_LENGTH,
            "maxCategoryLabelLength" to l.MAX_CATEGORY_LABEL_LENGTH, "minItems" to l.MIN_ITEMS, "maxItems" to l.MAX_ITEMS,
            "maxKeyLength" to l.MAX_KEY_LENGTH, "maxTitleLength" to l.MAX_TITLE_LENGTH, "maxAltLength" to l.MAX_ALT_LENGTH,
            "maxKeywords" to l.MAX_KEYWORDS, "maxKeywordLength" to l.MAX_KEYWORD_LENGTH, "maxVariants" to l.MAX_VARIANTS,
            "maxVariantBytes" to l.MAX_VARIANT_BYTES, "maxZones" to l.MAX_ZONES, "canvas" to l.CANVAS,
            "minZoneEdge" to l.MIN_ZONE_EDGE, "maxZoneRotation" to l.MAX_ZONE_ROTATION, "maxZoneFontLength" to l.MAX_ZONE_FONT_LENGTH,
            "maxZoneLabelLength" to l.MAX_ZONE_LABEL_LENGTH, "maxSlotLength" to l.MAX_SLOT_LENGTH,
            "maxZoneTextLength" to l.MAX_ZONE_TEXT_LENGTH, "maxZoneLines" to l.MAX_ZONE_LINES, "minFontSize" to l.MIN_FONT_SIZE,
            "maxFontSize" to l.MAX_FONT_SIZE, "maxCombinations" to l.MAX_COMBINATIONS,
            "maxCombinationKeyLength" to l.MAX_COMBINATION_KEY_LENGTH,
        )
        assertThat(mirrored).isEqualTo(limits)
    }

    @Test
    fun `le poids au plus d'un actif, les espaces d'un bord et les slugs réservés`() {
        val weights = StickerAssetFormat.entries.associate { it.wire to it.maxBytes }
        assertThat(weights).isEqualTo(vectors.getValue("assetMaxBytes").jsonObject.mapValues { it.value.jsonPrimitive.int })
        val whitespace = vectors.getValue("text").jsonObject.getValue("whitespace")
        assertThat(StickerPackRevisionLimits.TEXT_WHITESPACE).isEqualTo(StickerRefFixtures.ranges(whitespace))
        assertThat(StickerPackRevisionLimits.RESERVED_SLUGS)
            .isEqualTo(vectors.getValue("reservedSlugs").jsonArray.map { it.jsonPrimitive.content })
    }

    @Test
    fun `les humeurs sont celles de STICKER_MOODS, dans leur ordre`() {
        val source = repositoryFile("packages/shared/types/sticker-catalogue.ts").readText()
        val start = source.indexOf("export const STICKER_MOODS = [")
        val declaration = source.substring(start + "export const STICKER_MOODS = [".length, source.indexOf("] as const;", start))
        val moods = declaration.split(',').map { it.trim().trim('\'') }.filter(String::isNotEmpty)
        assertThat(StickerMood.entries.map { it.wire }).isEqualTo(moods)
    }

    @Test
    fun `lecture d'un manifeste`() {
        assertThat(vectors.list("read").mapNotNull(::mismatch)).isEmpty()
    }

    @Test
    fun `plusieurs invariants violés, dans l'ordre fixe`() {
        assertThat(vectors.list("order").mapNotNull(::mismatch)).isEmpty()
    }

    @Test
    fun `un manifeste porte de minItems à maxItems items, et un de trop n'est pas parcouru`() {
        val capacity = vectors.getValue("capacity").jsonObject
        val manifest = { count: Int ->
            val item = capacity.getValue("item").jsonObject
            val items = (0 until maxOf(0, count)).map { JsonObject(item + ("key" to JsonPrimitive("k-$it"))) }
            JsonObject(capacity.getValue("manifest").jsonObject + ("items" to JsonArray(items)))
        }
        val refused = listOf(StickerPackRevisionProblem("items", StickerPackRevisionProblem.Code.INVALID))
        val minItems = limits.getValue("minItems")
        val maxItems = limits.getValue("maxItems")
        assertThat(StickerPackRevision.read(manifest(minItems)).revision).isNotNull()
        assertThat(StickerPackRevision.read(manifest(maxItems)).revision).isNotNull()
        assertThat(StickerPackRevision.read(manifest(maxItems + 1)).problems).isEqualTo(refused)
        assertThat(StickerPackRevision.read(manifest(minItems - 1)).problems).isEqualTo(refused)
    }

    @Test
    fun `l'adresse d'un actif`() {
        val wrong = vectors.list("assetPath").filterNot { vector ->
            val variant = vector.getValue("variant").jsonObject
            val built = StickerPackVariant(
                lang = variant.getValue("lang").jsonPrimitive.content,
                format = checkNotNull(StickerAssetFormat.of(variant.getValue("format").jsonPrimitive.content)),
                sha256 = variant.getValue("sha256").jsonPrimitive.content,
                bytes = variant.getValue("bytes").jsonPrimitive.int,
            )
            val expected = vector.getValue("expected").jsonPrimitive.content
            built.assetPath == expected && expected.endsWith("/" + built.assetFile)
        }.map { it.label() }
        assertThat(wrong).isEmpty()
    }

    @Test
    fun `une copie relue est la même copie, et ne garde aucun champ hors du contrat`() {
        val revision = checkNotNull(StickerPackRevision.read(base).revision)
        assertThat(StickerPackRevision.read(revision.toJson()).revision).isEqualTo(revision)
        val forged = JsonObject(base.jsonObject + ("signedBy" to JsonPrimitive("meeshy")))
        assertThat(StickerPackRevision.read(forged).revision?.toJson()?.keys)
            .containsExactly("pack", "rev", "publisher", "names", "categories", "items", "combinations")
    }

    /** `null` quand le vecteur est rejoué à l'identique ; sinon son libellé et ce qui a été lu. */
    private fun mismatch(vector: JsonObject): String? {
        val input = if (vector.containsKey("input")) vector.getValue("input") else patched(vector)
        val reading = StickerPackRevision.read(input)
        val expected = vector.getValue("expected").jsonObject
        if (!expected.getValue("ok").jsonPrimitive.boolean) {
            val wanted = expected.getValue("problems").jsonArray.map {
                it.jsonObject.getValue("path").jsonPrimitive.content to it.jsonObject.getValue("code").jsonPrimitive.content
            }
            val got = reading.problems.map { it.path to it.code.wire }
            val shapeOnly = wanted.all { it.second == StickerPackRevisionProblem.Code.INVALID.wire }
            val same = reading.revision == null &&
                if (shapeOnly) got.sortedWith(PROBLEM_ORDER) == wanted.sortedWith(PROBLEM_ORDER) else got == wanted
            return if (same) null else "${vector.label()} → $got"
        }
        val revision = reading.revision ?: return "${vector.label()} → refusé ${reading.problems}"
        val copy = revision.toJson()
        val reread = StickerPackRevision.read(copy).revision
        return if (sameJson(copy, expected.getValue("revision")) && reread == revision) null else "${vector.label()} → $copy"
    }

    private fun patched(vector: JsonObject): JsonElement =
        (vector["patch"] as? JsonArray).orEmpty().fold(base) { manifest, operation ->
            val fields = operation.jsonObject
            val set = fields["set"]
            if (set != null) {
                at(manifest, set.jsonArray.map { it.jsonPrimitive.content }, fields.getValue("value"))
            } else {
                at(manifest, fields.getValue("delete").jsonArray.map { it.jsonPrimitive.content }, null)
            }
        }

    /** Pose `value` au chemin (un indice égal à la longueur ajoute en fin) ; `null` retire la clé d'un objet. */
    private fun at(node: JsonElement, path: List<String>, value: JsonElement?): JsonElement {
        val head = path.first()
        val rest = path.drop(1)
        return when (node) {
            is JsonArray -> {
                val index = head.toInt()
                val next = if (rest.isEmpty()) checkNotNull(value) else at(node[index], rest, value)
                JsonArray(if (index == node.size) node + next else node.mapIndexed { i, e -> if (i == index) next else e })
            }
            is JsonObject -> when {
                rest.isNotEmpty() -> JsonObject(node + (head to at(node.getValue(head), rest, value)))
                value == null -> JsonObject(node - head)
                else -> JsonObject(node + (head to value))
            }
            else -> error("chemin $path hors d'un objet ou d'une liste")
        }
    }

    /** Deux valeurs JSON égales, un nombre se comparant par sa VALEUR (`1` et `1.0` sont le même nombre). */
    private fun sameJson(a: JsonElement, b: JsonElement): Boolean = when {
        a is JsonObject && b is JsonObject -> a.keys == b.keys && a.keys.all { sameJson(a.getValue(it), b.getValue(it)) }
        a is JsonArray && b is JsonArray -> a.size == b.size && a.indices.all { sameJson(a[it], b[it]) }
        a is JsonNull || b is JsonNull -> a is JsonNull && b is JsonNull
        a is JsonPrimitive && b is JsonPrimitive -> when {
            a.isString || b.isString -> a.isString && b.isString && a.content == b.content
            else -> a.content == b.content || (a.content.toDoubleOrNull() ?: Double.NaN) == b.content.toDoubleOrNull()
        }
        else -> false
    }

    private fun repositoryFile(path: String): File =
        generateSequence(File(".").absoluteFile) { it.parentFile }.map { File(it, path) }.first { it.isFile }

    private companion object {
        const val PATH = "packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json"
        val PROBLEM_ORDER: Comparator<Pair<String, String>> = compareBy({ it.first }, { it.second })
    }
}
