package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * **Le manifeste d'une version de pack de stickers (#23141, #23225)** — `StickerPackRevision` de
 * `packages/shared/types/sticker-pack-revision.ts` : ce que publie un pack à chaque version IMMUABLE, et ce que lit
 * chaque client pour afficher un sticker cité par référence (`(pack, rev, key)`).
 *
 * [read] est le juge du FORMAT, le même que celui de la passerelle et du SDK iOS : il rend une COPIE qui ne porte que
 * les champs connus, ou ses problèmes. Aucune autre porte ne construit un manifeste depuis le réseau.
 */
@ConsistentCopyVisibility
data class StickerPackRevision internal constructor(
    val pack: String,
    val rev: Int,
    val publisher: StickerPackPublisher,
    /** Toujours en français, et dans les autres langues que l'éditeur sert. */
    val names: Map<String, StickerPackText>,
    /** En Meeshes ; `null` quand le pack est gratuit. */
    val price: Int?,
    /** Dans l'ordre de l'éditeur ; un item en nomme une par sa clé. */
    val categories: List<StickerPackCategory>,
    val items: List<StickerPackItem>,
    val combinations: List<StickerCombination>,
) {
    /** La copie, telle que le web l'écrit : `price` n'y figure que pour un pack payant. */
    fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("pack", JsonPrimitive(pack))
            put("rev", JsonPrimitive(rev))
            put("publisher", publisher.toJson())
            put("names", JsonObject(names.mapValues { it.value.toJson() }))
            price?.let { put("price", JsonPrimitive(it)) }
            put("categories", JsonArray(categories.map(StickerPackCategory::toJson)))
            put("items", JsonArray(items.map(StickerPackItem::toJson)))
            put("combinations", JsonArray(combinations.map(StickerCombination::toJson)))
        },
    )

    companion object {
        /**
         * **Lit le manifeste d'une version de pack** — `readStickerPackRevision`. Rend la copie, ou ses problèmes :
         * `invalid` quand la forme refuse un champ (et rien d'autre), sinon chaque invariant violé, dans un ordre
         * fixe. Un manifeste de plus de `MAX_ITEMS` items est refusé sans être parcouru.
         */
        fun read(input: JsonElement?): StickerPackRevisionReading = StickerPackRevisionJudge.read(input)
    }
}

/** L'éditeur d'un pack, tel que la passerelle le pose dans le manifeste avant de le juger. */
data class StickerPackPublisher(val slug: String, val name: String, val verified: Boolean, val official: Boolean) {
    fun toJson(): JsonObject = JsonObject(
        mapOf(
            "slug" to JsonPrimitive(slug), "name" to JsonPrimitive(name),
            "verified" to JsonPrimitive(verified), "official" to JsonPrimitive(official),
        ),
    )
}

/** Le nom d'un pack dans une langue, et sa description. */
data class StickerPackText(val name: String, val description: String) {
    fun toJson(): JsonObject = JsonObject(mapOf("name" to JsonPrimitive(name), "description" to JsonPrimitive(description)))
}

/** Une catégorie du pack : la variété des suggestions et le libellé de la fiche d'un sticker. Elle appartient à son manifeste. */
data class StickerPackCategory(val key: String, val labels: Map<String, String>) {
    fun toJson(): JsonObject = JsonObject(mapOf("key" to JsonPrimitive(key), "labels" to strings(labels)))
}

/** Une combinaison du pack : deux moitiés et la fusion qu'affiche leur réunion, chacune nommée par sa clé d'item. */
data class StickerCombination(val key: String, val a: String, val b: String, val fusion: String) {
    fun toJson(): JsonObject = JsonObject(
        mapOf("key" to JsonPrimitive(key), "a" to JsonPrimitive(a), "b" to JsonPrimitive(b), "fusion" to JsonPrimitive(fusion)),
    )
}

/** Les deux formats d'un actif : un film `.lottie` ou une image `.webp`, chacun avec son poids au plus. */
enum class StickerAssetFormat(val wire: String, val maxBytes: Int) {
    LOTTIE("lottie", 98_304),
    WEBP("webp", 512_000);

    companion object {
        fun of(wire: String): StickerAssetFormat? = entries.firstOrNull { it.wire == wire }
    }
}

/** Un actif pour une langue, ou pour toutes (`*`), adressé par son empreinte. */
data class StickerPackVariant(
    override val lang: String,
    val format: StickerAssetFormat,
    /** L'empreinte SHA-256 de l'actif, en hexadécimal minuscule. */
    val sha256: String,
    val bytes: Int,
) : StickerLanguageVariant {

    /** Le nom de fichier de l'actif : seize caractères de l'empreinte, puis son format. Un cache se juge à l'empreinte ENTIÈRE. */
    val assetFile: String get() = "${sha256.take(16)}.${format.wire}"

    /** L'adresse de l'actif, servie sans expiration : `/api/v1/pack-assets/<sha16>.<ext>`. */
    val assetPath: String get() = "/api/v1/pack-assets/$assetFile"

    fun toJson(): JsonObject = JsonObject(
        mapOf(
            "lang" to JsonPrimitive(lang), "format" to JsonPrimitive(format.wire),
            "sha256" to JsonPrimitive(sha256), "bytes" to JsonPrimitive(bytes),
        ),
    )
}

/** Une zone de texte d'un item : où l'expéditeur écrit, et comment la mise en page commune la remplit. */
data class StickerPackTextZone(
    override val slot: String,
    val label: String,
    override val box: StickerTextBox,
    override val defaultText: String,
    override val maxLength: Int,
    override val maxLines: Int,
    override val minFontSize: Int,
    override val maxFontSize: Int,
    val color: String,
    override val weight: StickerTextWeight,
    val align: StickerTextAlign,
    /** En degrés, de part et d'autre ; `null` quand la zone est droite. */
    val rotation: Double?,
    override val font: String?,
    /** Ses morceaux (#23531) ; `null` sans morceaux, ou quand ce lecteur ne lit pas leur répartition. */
    val split: StickerZoneSplit?,
) : StickerTextItemZone {
    fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("slot", JsonPrimitive(slot))
            put("label", JsonPrimitive(label))
            put("box", box.toJson())
            put("defaultText", JsonPrimitive(defaultText))
            put("maxLength", JsonPrimitive(maxLength))
            put("maxLines", JsonPrimitive(maxLines))
            put("minFontSize", JsonPrimitive(minFontSize))
            put("maxFontSize", JsonPrimitive(maxFontSize))
            put("color", JsonPrimitive(color))
            put("weight", JsonPrimitive(weight.wire))
            put("align", JsonPrimitive(align.wire))
            rotation?.let { put("rotation", JsonPrimitive(it)) }
            font?.let { put("font", JsonPrimitive(it)) }
            split?.let { put("split", it.toJson()) }
        },
    )
}

/** Un item d'une version de pack : sa clé, ses titres, son repli, son sens, ses variantes, ses zones et ses jauges. */
data class StickerPackItem(
    val key: String,
    /** Toujours en français, et dans les autres langues que l'éditeur sert. */
    val titles: Map<String, String>,
    val alt: String,
    val meaning: StickerPackItemMeaning,
    val variants: List<StickerPackVariant>,
    val zones: List<StickerPackTextZone>,
    /** Les jauges que ce lecteur comprend (#23532), qui lisent une zone de l'item ; vide sans jauge. */
    val gauges: List<StickerValueGauge>,
    /** Sa sorte déclarée (#23999) ; `null` avant la norme, ou quand ce lecteur ne la connaît pas. */
    val sort: StickerSort?,
) {
    /** La copie du web : `gauges` n'est écrit que s'il en porte une, `sort` que s'il est connu. */
    fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("key", JsonPrimitive(key))
            put("titles", strings(titles))
            put("alt", JsonPrimitive(alt))
            put("meaning", meaning.toJson())
            put("variants", JsonArray(variants.map(StickerPackVariant::toJson)))
            put("zones", JsonArray(zones.map(StickerPackTextZone::toJson)))
            if (gauges.isNotEmpty()) put("gauges", JsonArray(gauges.map(StickerValueGauge::toJson)))
            sort?.let { put("sort", JsonPrimitive(it.wire)) }
        },
    )
}

/** Le sens d'un item. Une humeur inconnue ou un moment illisible s'effacent, sans refuser l'item. */
data class StickerPackItemMeaning(
    val mood: StickerMood?,
    /** La clé d'une catégorie du MÊME manifeste. */
    val category: String?,
    val keywords: Map<String, List<String>>,
    val moment: StickerMomentFace?,
) {
    fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("keywords", JsonObject(keywords.mapValues { (_, words) -> JsonArray(words.map(::JsonPrimitive)) }))
            mood?.let { put("mood", JsonPrimitive(it.wire)) }
            category?.let { put("category", JsonPrimitive(it)) }
            moment?.let { put("moment", it.toJson()) }
        },
    )
}

/** Un problème d'un manifeste : `path` suit le manifeste (`items.2.variants.1.lang`), vide pour le manifeste entier. */
data class StickerPackRevisionProblem(val path: String, val code: Code) {

    enum class Code(val wire: String) {
        INVALID("invalid"),
        RESERVED_SLUG("reserved-slug"),
        DUPLICATE_CATEGORY("duplicate-category"),
        DUPLICATE_KEY("duplicate-key"),
        UNKNOWN_CATEGORY("unknown-category"),
        MISSING_ANY_VARIANT("missing-any-variant"),
        DUPLICATE_VARIANT("duplicate-variant"),
        VARIANT_TOO_HEAVY("variant-too-heavy"),
        ASSET_ADDRESS_COLLISION("asset-address-collision"),
        DUPLICATE_SLOT("duplicate-slot"),
        ZONES_OVERLAP("zones-overlap"),
        ZONE_OUTSIDE("zone-outside"),
        FONT_RANGE("font-range"),
        DEFAULT_TOO_LONG("default-too-long"),
        DEFAULT_OVERFLOWS("default-overflows"),
        LONGEST_OVERFLOWS("longest-overflows"),
        COMBINATION_UNKNOWN_ITEM("combination-unknown-item"),
        COMBINATION_FUSION_HAS_ZONES("combination-fusion-has-zones"),
        COMBINATION_FUSION_IS_A_HALF("combination-fusion-is-a-half"),
        DUPLICATE_COMBINATION_KEY("duplicate-combination-key"),
        COMBINATION_PAIR_TAKEN("combination-pair-taken"),
    }

    override fun toString(): String = "$path:${code.wire}"
}

/** Ce que rend le juge : la copie du manifeste, ou ses problèmes. */
sealed interface StickerPackRevisionReading {
    data class Admitted(override val revision: StickerPackRevision) : StickerPackRevisionReading {
        override val problems: List<StickerPackRevisionProblem> get() = emptyList()
    }

    data class Refused(override val problems: List<StickerPackRevisionProblem>) : StickerPackRevisionReading {
        override val revision: StickerPackRevision? get() = null
    }

    val revision: StickerPackRevision?
    val problems: List<StickerPackRevisionProblem>
}

internal fun StickerTextBox.toJson(): JsonObject = JsonObject(
    mapOf("x" to JsonPrimitive(x), "y" to JsonPrimitive(y), "width" to JsonPrimitive(width), "height" to JsonPrimitive(height)),
)

internal fun strings(map: Map<String, String>): JsonObject = JsonObject(map.mapValues { JsonPrimitive(it.value) })
