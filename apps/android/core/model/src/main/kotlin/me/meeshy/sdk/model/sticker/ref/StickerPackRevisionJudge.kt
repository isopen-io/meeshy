package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.sticker.ref.StickerPackRevisionProblem.Code

/**
 * **Le juge d'un manifeste (#23141, #23225)** — `readStickerPackRevision` : la forme d'abord ([StickerManifestShape]),
 * puis les invariants d'un manifeste de bonne forme, dans l'ordre des champs — le slug, les catégories, les items un à
 * un, les combinaisons. Miroir de `StickerPackRevision+Reading.swift`.
 */
internal object StickerPackRevisionJudge {

    fun read(input: JsonElement?): StickerPackRevisionReading {
        val items = (input as? JsonObject)?.get("items") as? JsonArray
        if (items != null && items.size > StickerPackRevisionLimits.MAX_ITEMS) return refused(listOf(problem("items", Code.INVALID)))
        val shape = StickerManifestShape()
        val parsed = shape.revision(input)
        val strays = prototypeKeyProblems(input)
        if (parsed == null || shape.issues.isNotEmpty()) {
            val invalid = shape.issues.map { problem(it.path.joinToString("."), Code.INVALID) }
            return refused(strays + invalid.ifEmpty { listOf(problem("", Code.INVALID)) })
        }
        if (strays.isNotEmpty()) return refused(strays)
        val problems = invariantProblems(parsed)
        return if (problems.isEmpty()) StickerPackRevisionReading.Admitted(parsed) else refused(problems)
    }

    /** La clé `__proto__` d'une carte de langue : ce n'est pas une langue, et la forme de zod la tait. Elle est dite ici, à son chemin. */
    private fun prototypeKeyProblems(input: JsonElement?): List<StickerPackRevisionProblem> {
        val fields = input as? JsonObject ?: return emptyList()
        val categories = (fields["categories"] as? JsonArray).orEmpty().mapIndexed { i, category ->
            "categories.$i.labels" to (category as? JsonObject)?.get("labels")
        }
        val items = (fields["items"] as? JsonArray).orEmpty().flatMapIndexed { i, item ->
            val entry = item as? JsonObject
            listOf(
                "items.$i.titles" to entry?.get("titles"),
                "items.$i.meaning.keywords" to (entry?.get("meaning") as? JsonObject)?.get("keywords"),
            )
        }
        return (listOf("names" to fields["names"]) + categories + items).mapNotNull { (path, map) ->
            val strayed = (map as? JsonObject)?.containsKey(StickerManifestShape.PROTOTYPE_KEY) == true
            if (strayed) problem("$path.${StickerManifestShape.PROTOTYPE_KEY}", Code.INVALID) else null
        }
    }

    private fun invariantProblems(revision: StickerPackRevision): List<StickerPackRevisionProblem> {
        val categoryKeys = revision.categories.map(StickerPackCategory::key)
        val declared = categoryKeys.toSet()
        val assets = firstVariantAtEachAddress(revision.items)
        val reserved = if (revision.pack in StickerPackRevisionLimits.RESERVED_SLUGS) listOf(problem("pack", Code.RESERVED_SLUG)) else emptyList()
        return reserved +
            repeatedIndices(categoryKeys).map { problem("categories.$it.key", Code.DUPLICATE_CATEGORY) } +
            repeatedIndices(revision.items.map(StickerPackItem::key)).map { problem("items.$it.key", Code.DUPLICATE_KEY) } +
            revision.items.flatMapIndexed { i, item -> itemProblems(item, "items.$i", declared, assets) } +
            combinationProblems(revision.items, revision.combinations)
    }

    /** Les indices qui répètent une valeur déjà vue plus tôt dans la liste. */
    private fun repeatedIndices(values: List<String>): List<Int> {
        val seen = mutableSetOf<String>()
        return values.indices.filter { !seen.add(values[it]) }
    }

    /** À chaque adresse, la PREMIÈRE variante du manifeste qui la porte, items puis variantes dans l'ordre. */
    private fun firstVariantAtEachAddress(items: List<StickerPackItem>): Map<String, StickerPackVariant> =
        items.flatMap(StickerPackItem::variants).groupBy(StickerPackVariant::assetFile).mapValues { it.value.first() }

    /** Sa catégorie d'abord, que le manifeste doit déclarer ; puis ses variantes et ses zones. */
    private fun itemProblems(
        item: StickerPackItem,
        path: String,
        categories: Set<String>,
        assets: Map<String, StickerPackVariant>,
    ): List<StickerPackRevisionProblem> {
        val category = item.meaning.category
        val unknown = if (category != null && category !in categories) listOf(problem("$path.meaning.category", Code.UNKNOWN_CATEGORY)) else emptyList()
        return unknown + variantProblems(item.variants, path, assets) + zoneProblems(item.zones, path)
    }

    /**
     * La variante `*` exigée, puis chaque variante en double, trop lourde, ou à une adresse que la PREMIÈRE variante
     * qui la porte lie à un AUTRE actif (autre empreinte ou autre poids) : sans cela, un éditeur ferait voir à un
     * destinataire l'image qu'il n'a pas citée.
     */
    private fun variantProblems(
        variants: List<StickerPackVariant>,
        path: String,
        assets: Map<String, StickerPackVariant>,
    ): List<StickerPackRevisionProblem> {
        val twice = repeatedIndices(variants.map(StickerPackVariant::lang)).toSet()
        val missing = if (variants.none { it.lang == StickerVariantResolver.ANY_LANGUAGE }) listOf(problem("$path.variants", Code.MISSING_ANY_VARIANT)) else emptyList()
        return missing + variants.flatMapIndexed { j, variant ->
            val first = assets[variant.assetFile] ?: variant
            listOfNotNull(
                problem("$path.variants.$j.lang", Code.DUPLICATE_VARIANT).takeIf { j in twice },
                problem("$path.variants.$j.bytes", Code.VARIANT_TOO_HEAVY).takeIf { variant.bytes > variant.format.maxBytes },
                problem("$path.variants.$j", Code.ASSET_ADDRESS_COLLISION)
                    .takeIf { first.sha256 != variant.sha256 || first.bytes != variant.bytes },
            )
        }
    }

    /** Les noms en double, les chevauchements (une fois par zone), puis zone par zone. */
    private fun zoneProblems(zones: List<StickerPackTextZone>, path: String): List<StickerPackRevisionProblem> =
        repeatedIndices(zones.map(StickerPackTextZone::slot)).map { problem("$path.zones.$it.slot", Code.DUPLICATE_SLOT) } +
            zones.indices.filter { i -> zones.take(i).any { overlaps(zones[i].box, it.box) } }
                .map { problem("$path.zones.$it.box", Code.ZONES_OVERLAP) } +
            zones.flatMapIndexed { i, zone -> singleZoneProblems(zone, "$path.zones.$i") }

    /** Une zone mal formée d'abord ; une zone bien formée doit loger son texte par défaut et le plus long texte admis. */
    private fun singleZoneProblems(zone: StickerPackTextZone, path: String): List<StickerPackRevisionProblem> {
        val canvas = StickerPackRevisionLimits.CANVAS
        val misshapen = listOfNotNull(
            problem("$path.box", Code.ZONE_OUTSIDE).takeIf { zone.box.x + zone.box.width > canvas || zone.box.y + zone.box.height > canvas },
            problem("$path.minFontSize", Code.FONT_RANGE).takeIf { zone.minFontSize > zone.maxFontSize },
            problem("$path.defaultText", Code.DEFAULT_TOO_LONG).takeIf { zone.defaultText.length > zone.maxLength },
        )
        if (misshapen.isNotEmpty()) return misshapen
        return listOfNotNull(
            problem("$path.defaultText", Code.DEFAULT_OVERFLOWS).takeIf { StickerTextLayout.fit(zone.defaultText, zone) == null },
            problem("$path.maxLength", Code.LONGEST_OVERFLOWS).takeIf { StickerTextLayout.fit("M".repeat(zone.maxLength), zone) == null },
        )
    }

    /** Deux boîtes se chevauchent quand elles partagent une surface : deux zones qui se touchent ne se chevauchent pas. */
    private fun overlaps(a: StickerTextBox, b: StickerTextBox): Boolean =
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

    /**
     * Un rôle qui ne nomme aucun item est dit d'abord, et seul. Sinon, chaque fusion à zones de texte, puis ce que
     * refuse la table que lisent les clients. Une clé nomme le PREMIER item qui la porte.
     */
    private fun combinationProblems(items: List<StickerPackItem>, combinations: List<StickerCombination>): List<StickerPackRevisionProblem> {
        val keys = items.map(StickerPackItem::key).toSet()
        val unknown = combinations.flatMapIndexed { k, combination ->
            listOf("a" to combination.a, "b" to combination.b, "fusion" to combination.fusion)
                .filter { it.second !in keys }
                .map { problem("combinations.$k.${it.first}", Code.COMBINATION_UNKNOWN_ITEM) }
        }
        if (unknown.isNotEmpty()) return unknown
        val named = items.groupBy(StickerPackItem::key).mapValues { it.value.first() }
        val fusionsWithZones = combinations.mapIndexedNotNull { k, combination ->
            problem("combinations.$k.fusion", Code.COMBINATION_FUSION_HAS_ZONES).takeIf { named[combination.fusion]?.zones?.isNotEmpty() == true }
        }
        val refused = StickerCombinationTable.refusals(combinations).map { (k, refusal) ->
            when (refusal) {
                StickerCombinationTable.Refusal.MALFORMED -> problem("combinations.$k", Code.INVALID)
                StickerCombinationTable.Refusal.FUSION_IS_A_HALF -> problem("combinations.$k.fusion", Code.COMBINATION_FUSION_IS_A_HALF)
                StickerCombinationTable.Refusal.KEY_TAKEN -> problem("combinations.$k.key", Code.DUPLICATE_COMBINATION_KEY)
                StickerCombinationTable.Refusal.PAIR_TAKEN -> problem("combinations.$k", Code.COMBINATION_PAIR_TAKEN)
            }
        }
        return fusionsWithZones + refused
    }

    private fun problem(path: String, code: Code) = StickerPackRevisionProblem(path, code)

    private fun refused(problems: List<StickerPackRevisionProblem>) = StickerPackRevisionReading.Refused(problems)
}

/**
 * **La table des combinaisons (#22857)** — `stickerCombinationTable` de `utils/sticker-combinations.ts` : une clé ne
 * désigne qu'une combinaison, et deux stickers n'ont qu'une fusion. La première déclarée l'emporte, et la table dit ce
 * qu'elle a refusé et pourquoi.
 */
object StickerCombinationTable {

    enum class Refusal { MALFORMED, FUSION_IS_A_HALF, KEY_TAKEN, PAIR_TAKEN }

    /** Les combinaisons admises, dans l'ordre de leur publication. */
    fun admitted(declared: List<StickerCombination>): List<StickerCombination> {
        val refused = refusals(declared).map { it.first }.toSet()
        return declared.filterIndexed { index, _ -> index !in refused }
    }

    /** Chaque combinaison refusée, par son indice dans `declared`, avec sa raison. */
    fun refusals(declared: List<StickerCombination>): List<Pair<Int, Refusal>> {
        val keys = mutableSetOf<String>()
        val pairs = mutableSetOf<Pair<String, String>>()
        return declared.mapIndexedNotNull { index, combination ->
            val refusal = when {
                !isKey(combination.key) || listOf(combination.a, combination.b, combination.fusion).any(String::isEmpty) -> Refusal.MALFORMED
                combination.fusion == combination.a || combination.fusion == combination.b -> Refusal.FUSION_IS_A_HALF
                combination.key in keys -> Refusal.KEY_TAKEN
                (combination.a to combination.b) in pairs -> Refusal.PAIR_TAKEN
                else -> null
            }
            if (refusal == null) {
                keys += combination.key
                pairs += combination.a to combination.b
                pairs += combination.b to combination.a
            }
            refusal?.let { index to it }
        }
    }

    /** `^[a-z0-9-]+(?:\.[a-z0-9-]+)?$`. */
    private fun isKey(key: String): Boolean {
        val parts = key.split('.')
        return parts.size <= 2 && parts.all { part -> part.isNotEmpty() && part.all { it in 'a'..'z' || it in '0'..'9' || it == '-' } }
    }
}
