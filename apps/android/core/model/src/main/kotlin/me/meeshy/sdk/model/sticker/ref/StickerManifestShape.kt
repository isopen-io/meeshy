package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import me.meeshy.sdk.model.sticker.ref.StickerPackRevisionLimits as L

/**
 * **La FORME d'un manifeste de pack (#23141, #23225)** — `revisionSchema` de `sticker-pack-revision.ts`, lu comme le
 * lit zod, et comme le lit `StickerManifestShape` du SDK iOS : chaque champ connu, typé, ou un problème à son chemin.
 * Les clés inconnues restent dehors.
 *
 * Un problème ARRÊTE ce qui le contient (un type faux, une clé de langue inconnue) ou non (une valeur du bon type
 * qu'une règle refuse) : c'est ce qui décide si l'exigence du français se juge encore dans une carte de langue. Les
 * bornes d'une liste se jugent toujours, même sur ce qui n'est pas une liste.
 */
internal class StickerManifestShape {

    data class Issue(val path: List<String>, val aborts: Boolean)

    private val reported = mutableListOf<Issue>()
    val issues: List<Issue> get() = reported

    private fun report(path: List<String>, aborts: Boolean) {
        reported += Issue(path, aborts)
    }

    fun revision(value: JsonElement?): StickerPackRevision? {
        val f = obj(value, emptyList()) ?: return null
        val pack = string(f["pack"], listOf("pack")) { L.isSlug(it, L.MAX_PACK_SLUG_LENGTH) }
        val rev = integer(f["rev"], listOf("rev"), 1..L.MAX_REV)
        val publisher = publisher(f["publisher"], listOf("publisher"))
        val names = languageMap(f["names"], listOf("names"), frenchFirst = true) { v, p -> packText(v, p) }
        val price = optionalInteger(f["price"], listOf("price"), 1..L.MAX_PRICE)
        val categories = if (f["categories"] == null) emptyList() else {
            array(f["categories"], listOf("categories"), maximum = L.MAX_CATEGORIES) { v, p -> category(v, p) }
        }
        val items = array(f["items"], listOf("items"), L.MIN_ITEMS, L.MAX_ITEMS) { v, p -> item(v, p) }
        val combinations = if (f["combinations"] == null) emptyList() else {
            array(f["combinations"], listOf("combinations"), maximum = L.MAX_COMBINATIONS) { v, p -> combination(v, p) }
        }
        return StickerPackRevision(
            pack = pack ?: return null, rev = rev ?: return null, publisher = publisher ?: return null,
            names = names ?: return null, price = (price ?: return null).value, categories = categories ?: return null,
            items = items ?: return null, combinations = combinations ?: return null,
        )
    }

    private fun publisher(value: JsonElement?, path: List<String>): StickerPackPublisher? {
        val f = obj(value, path) ?: return null
        val slug = string(f["slug"], path + "slug") { L.isSlug(it, L.MAX_PUBLISHER_SLUG_LENGTH) }
        val name = text(f["name"], path + "name", L.MAX_PUBLISHER_NAME_LENGTH)
        val verified = boolean(f["verified"], path + "verified")
        val official = boolean(f["official"], path + "official")
        return StickerPackPublisher(slug ?: return null, name ?: return null, verified ?: return null, official ?: return null)
    }

    private fun packText(value: JsonElement?, path: List<String>): StickerPackText? {
        val f = obj(value, path) ?: return null
        val name = text(f["name"], path + "name", L.MAX_NAME_LENGTH)
        val description = text(f["description"], path + "description", L.MAX_DESCRIPTION_LENGTH)
        return StickerPackText(name ?: return null, description ?: return null)
    }

    private fun category(value: JsonElement?, path: List<String>): StickerPackCategory? {
        val f = obj(value, path) ?: return null
        val key = string(f["key"], path + "key") { L.isSlug(it, L.MAX_CATEGORY_KEY_LENGTH) }
        val labels = languageMap(f["labels"], path + "labels", frenchFirst = true) { v, p -> text(v, p, L.MAX_CATEGORY_LABEL_LENGTH) }
        return StickerPackCategory(key ?: return null, labels ?: return null)
    }

    private fun combination(value: JsonElement?, path: List<String>): StickerCombination? {
        val f = obj(value, path) ?: return null
        val key = string(f["key"], path + "key") { L.isSlug(it, L.MAX_COMBINATION_KEY_LENGTH) }
        val a = string(f["a"], path + "a", StickerRefPattern::isItemKey)
        val b = string(f["b"], path + "b", StickerRefPattern::isItemKey)
        val fusion = string(f["fusion"], path + "fusion", StickerRefPattern::isItemKey)
        return StickerCombination(key ?: return null, a ?: return null, b ?: return null, fusion ?: return null)
    }

    private fun item(value: JsonElement?, path: List<String>): StickerPackItem? {
        val f = obj(value, path) ?: return null
        val key = string(f["key"], path + "key", StickerRefPattern::isItemKey)
        val titles = languageMap(f["titles"], path + "titles", frenchFirst = true) { v, p -> text(v, p, L.MAX_TITLE_LENGTH) }
        val alt = text(f["alt"], path + "alt", L.MAX_ALT_LENGTH)
        val meaning = meaning(f["meaning"], path + "meaning")
        val variants = array(f["variants"], path + "variants", 1, L.MAX_VARIANTS) { v, p -> variant(v, p) }
        val zones = if (f["zones"] == null) emptyList() else {
            array(f["zones"], path + "zones", maximum = L.MAX_ZONES) { v, p -> zone(v, p) }
        }
        zones ?: return null
        return StickerPackItem(
            key = key ?: return null, titles = titles ?: return null, alt = alt ?: return null, meaning = meaning ?: return null,
            variants = variants ?: return null, zones = zones,
            gauges = StickerValueGauge.read(f["gauges"], zones.map(StickerPackZone::slot)),
            sort = (f["sort"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.let(StickerSort::of),
        )
    }

    /** L'humeur et le moment ne se refusent pas : hors de `StickerMood`, ou illisibles, ils s'effacent de la copie. */
    private fun meaning(value: JsonElement?, path: List<String>): StickerPackItemMeaning? {
        val f = obj(value, path) ?: return null
        val category = optionalString(f["category"], path + "category") { L.isSlug(it, L.MAX_CATEGORY_KEY_LENGTH) }
        val keywords = f["keywords"]?.let { words ->
            languageMap(words, path + "keywords", frenchFirst = false) { v, p -> keywords(v, p) }
        } ?: if (f.containsKey("keywords")) return null else emptyMap()
        return StickerPackItemMeaning(
            mood = (f["mood"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.let(StickerMood::of),
            category = (category ?: return null).value,
            keywords = keywords,
            moment = StickerMomentFace.read(f["moment"]),
        )
    }

    private fun keywords(value: JsonElement?, path: List<String>): List<String>? =
        array(value, path, maximum = L.MAX_KEYWORDS) { v, p -> text(v, p, L.MAX_KEYWORD_LENGTH) }

    private fun variant(value: JsonElement?, path: List<String>): StickerPackVariant? {
        val f = obj(value, path) ?: return null
        val languages = StickerRefLimits.PACK_LANGUAGES + StickerVariantResolver.ANY_LANGUAGE
        val lang = choice(f["lang"], path + "lang") { it.takeIf(languages::contains) }
        val format = choice(f["format"], path + "format", StickerAssetFormat::of)
        val sha256 = string(f["sha256"], path + "sha256") { StickerRefPattern.isLowerHex(it, 64) }
        val bytes = integer(f["bytes"], path + "bytes", 1..L.MAX_VARIANT_BYTES)
        return StickerPackVariant(lang ?: return null, format ?: return null, sha256 ?: return null, bytes ?: return null)
    }

    private fun zone(value: JsonElement?, path: List<String>): StickerPackZone? {
        val f = obj(value, path) ?: return null
        val fonts = L.MIN_FONT_SIZE..L.MAX_FONT_SIZE
        val tilt = L.MAX_ZONE_ROTATION.toDouble()
        val slot = string(f["slot"], path + "slot", StickerRefPattern::isSlotName)
        val label = text(f["label"], path + "label", L.MAX_ZONE_LABEL_LENGTH)
        val box = box(f["box"], path + "box")
        val defaultText = text(f["defaultText"], path + "defaultText", L.MAX_ZONE_TEXT_LENGTH)
        val maxLength = integer(f["maxLength"], path + "maxLength", 1..L.MAX_ZONE_TEXT_LENGTH)
        val maxLines = integer(f["maxLines"], path + "maxLines", 1..L.MAX_ZONE_LINES)
        val minFontSize = integer(f["minFontSize"], path + "minFontSize", fonts)
        val maxFontSize = integer(f["maxFontSize"], path + "maxFontSize", fonts)
        val color = string(f["color"], path + "color", L::isColor)
        val weight = choice(f["weight"], path + "weight", StickerTextWeight::of)
        val align = choice(f["align"], path + "align", StickerTextAlign::of)
        val rotation = optionalNumber(f["rotation"], path + "rotation", -tilt..tilt)
        val font = optionalString(f["font"], path + "font", L::isZoneFont)
        return StickerPackZone(
            slot = slot ?: return null, label = label ?: return null, box = box ?: return null,
            defaultText = defaultText ?: return null, maxLength = maxLength ?: return null, maxLines = maxLines ?: return null,
            minFontSize = minFontSize ?: return null, maxFontSize = maxFontSize ?: return null, color = color ?: return null,
            weight = weight ?: return null, align = align ?: return null, rotation = (rotation ?: return null).value,
            font = (font ?: return null).value, split = StickerZoneSplit.read(f["split"], box, minFontSize),
        )
    }

    private fun box(value: JsonElement?, path: List<String>): StickerTextBox? {
        val f = obj(value, path) ?: return null
        val edges = L.MIN_ZONE_EDGE..L.CANVAS
        val x = integer(f["x"], path + "x", 0..L.CANVAS)
        val y = integer(f["y"], path + "y", 0..L.CANVAS)
        val width = integer(f["width"], path + "width", edges)
        val height = integer(f["height"], path + "height", edges)
        return StickerTextBox(x ?: return null, y ?: return null, width ?: return null, height ?: return null)
    }

    // Les lectures élémentaires.

    /** Un objet : ses champs, ou un problème qui arrête. */
    private fun obj(value: JsonElement?, path: List<String>): JsonObject? =
        value as? JsonObject ?: null.also { report(path, aborts = true) }

    private fun string(value: JsonElement?, path: List<String>, rule: (String) -> Boolean): String? {
        val text = (value as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null.also { report(path, aborts = true) }
        return text.takeIf(rule) ?: null.also { report(path, aborts = false) }
    }

    private fun text(value: JsonElement?, path: List<String>, max: Int): String? = string(value, path) { L.isText(it, max) }

    private fun boolean(value: JsonElement?, path: List<String>): Boolean? {
        val primitive = (value as? JsonPrimitive)?.takeIf { !it.isString && it !is JsonNull && it.content in BOOLEANS }
        return primitive?.content?.toBooleanStrict() ?: null.also { report(path, aborts = true) }
    }

    /** Une valeur parmi celles d'une liste fermée : toute autre arrête. */
    private fun <T> choice(value: JsonElement?, path: List<String>, among: (String) -> T?): T? {
        val raw = (value as? JsonPrimitive)?.takeIf { it.isString }?.content
        return raw?.let(among) ?: null.also { report(path, aborts = true) }
    }

    /** `z.optional(z.nullable(z.int()))` : absent ou nul, `Present(null)` ; un refus rend `null`. */
    private fun optionalInteger(value: JsonElement?, path: List<String>, range: IntRange): Present<Int?>? =
        if (value == null || value is JsonNull) Present(null) else integer(value, path, range)?.let(::Present)

    /** `z.optional(z.string())` : absent, `Present(null)` ; nul ou refusé, `null`. */
    private fun optionalString(value: JsonElement?, path: List<String>, rule: (String) -> Boolean): Present<String?>? =
        if (value == null) Present(null) else string(value, path, rule)?.let(::Present)

    /** `z.optional(z.number())` puis ses bornes : autre chose qu'un nombre arrête, hors des bornes dit un problème. */
    private fun optionalNumber(value: JsonElement?, path: List<String>, range: ClosedFloatingPointRange<Double>): Present<Double?>? {
        if (value == null) return Present(null)
        val number = value.finite() ?: return null.also { report(path, aborts = true) }
        return if (number in range) Present(number) else null.also { report(path, aborts = false) }
    }

    /**
     * `z.int()` puis ses bornes : un nombre qui n'est pas un entier arrête ; un entier hors des entiers sûrs dit les
     * deux problèmes (sa sûreté, puis sa borne) ; un entier hors des bornes en dit un.
     */
    private fun integer(value: JsonElement?, path: List<String>, range: IntRange): Int? {
        val number = value.finite()?.takeIf { it == kotlin.math.truncate(it) } ?: return null.also { report(path, aborts = true) }
        if (kotlin.math.abs(number) > MAX_SAFE_INTEGER) {
            report(path, aborts = false)
            report(path, aborts = false)
            return null
        }
        return number.toLong().takeIf { it in range.first.toLong()..range.last.toLong() }?.toInt()
            ?: null.also { report(path, aborts = false) }
    }

    /** Une liste : chaque élément à son indice, puis ses bornes, que zod juge sur toute valeur qui a une longueur. */
    private fun <T> array(
        value: JsonElement?,
        path: List<String>,
        minimum: Int? = null,
        maximum: Int,
        element: (JsonElement, List<String>) -> T?,
    ): List<T>? {
        var elements: List<T>? = null
        if (value is JsonArray) {
            val read = value.mapIndexed { index, entry -> element(entry, path + index.toString()) }
            elements = read.takeIf { all -> all.none { it == null } }?.map { it as T }
        } else {
            report(path, aborts = true)
        }
        val length = value?.let(::lengthOf) ?: return elements
        if (minimum != null && !(length >= minimum)) {
            report(path, aborts = false)
            elements = null
        }
        if (!(length <= maximum)) {
            report(path, aborts = false)
            elements = null
        }
        return elements
    }

    /** Une carte des sept langues : une clé inconnue arrête, `__proto__` est tue, le français exigé se juge si rien n'a arrêté. */
    private fun <T> languageMap(
        value: JsonElement?,
        path: List<String>,
        frenchFirst: Boolean,
        entry: (JsonElement, List<String>) -> T?,
    ): Map<String, T>? {
        val f = obj(value, path) ?: return null
        val start = reported.size
        var failed = false
        val map = f.keys.sorted().filter { it != PROTOTYPE_KEY }.mapNotNull { key ->
            if (key !in StickerRefLimits.PACK_LANGUAGES) {
                report(path + key, aborts = true)
                failed = true
                return@mapNotNull null
            }
            val read = entry(f.getValue(key), path + key)
            if (read == null) failed = true
            read?.let { key to it }
        }.toMap()
        if (frenchFirst && !f.containsKey(FRENCH) && reported.subList(start, reported.size).none(Issue::aborts)) {
            report(path + FRENCH, aborts = false)
            failed = true
        }
        return if (failed) null else map
    }

    companion object {
        const val PROTOTYPE_KEY = "__proto__"
        private const val FRENCH = "fr"
        private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0
        private val BOOLEANS = setOf("true", "false")

        /** Ce que zod lit comme la longueur d'une valeur : une liste, un texte en unités UTF-16, ou le champ `length` numérique d'un objet. */
        private fun lengthOf(value: JsonElement): Double? = when (value) {
            is JsonArray -> value.size.toDouble()
            is JsonObject -> (value["length"] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
            is JsonPrimitive -> if (value.isString) value.content.length.toDouble() else null
        }
    }
}
