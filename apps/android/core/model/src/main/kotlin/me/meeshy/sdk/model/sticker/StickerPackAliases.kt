package me.meeshy.sdk.model.sticker

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/**
 * Un identifiant `créateur.pack.clé` (#23999) — `meeshy.humour.fou-rire`. Le miroir de `parseCanonicalStickerId`
 * (`packages/shared/types/sticker-pack-aliases.ts`).
 */
data class StickerCanonicalId(val publisher: String, val pack: String, val key: String) {
    override fun toString(): String = "$publisher.$pack.$key"

    companion object {
        fun parse(value: String): StickerCanonicalId? {
            val parts = value.split(".")
            if (parts.size != 3) return null
            val (publisher, pack, key) = parts
            if (!StickerPackAliases.isSegment(publisher, 2, 32) || !StickerPackAliases.isSegment(pack, 2, 32) ||
                !StickerPackAliases.isSegment(key, 1, 48)
            ) {
                return null
            }
            return StickerCanonicalId(publisher, pack, key)
        }
    }
}

/**
 * **La table d'alias des stickers (#23999, #24015)** — le découpage thématique a renommé les packs et les clés du
 * catalogue ; la table, générée par `tools/stickers-generateurs/packs-thematiques/decoupage.ts` et servie par
 * `GET /api/v1/sticker-packs/aliases`, dit où chaque ancien id est passé.
 *
 * Le miroir de `resolveStickerIdentity` et `stickerPackSuccessors` (`packages/shared/types/sticker-pack-aliases.ts`),
 * qui rejoue `fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json` : une identité d'hier rend sa place
 * d'aujourd'hui (`pack` to `clé`), une identité d'aujourd'hui se rend elle-même, une forme inconnue rend `null`.
 */
data class StickerPackAliases(
    val publisher: String,
    val packs: Map<String, Pack>,
    val items: Map<String, String>,
) {
    data class Pack(val dir: String, val successors: List<String>)

    /** Ce que désigne aujourd'hui un sticker nommé sous n'importe laquelle de ses formes ; `null` sinon. */
    fun resolve(identity: String): Pair<String, String>? {
        if ('/' in identity) return address(identity)?.let(::packReference)
        if (identity.startsWith(CATALOGUE_TEMPLATE)) return item(identity.removePrefix(CATALOGUE_TEMPLATE))
        if (identity.startsWith(PACK_TEMPLATE)) {
            val rest = identity.removePrefix(PACK_TEMPLATE)
            val dot = rest.indexOf('.')
            return if (dot == -1) null else resolve("${rest.substring(0, dot)}/${rest.substring(dot + 1)}")
        }
        item(identity)?.let { return it }
        if (identity.startsWith(MEE_TEMPLATE)) {
            val name = identity.removePrefix(MEE_TEMPLATE)
            return MEE_DIRS.firstNotNullOfOrNull { item("$it.$name") }
        }
        return StickerCanonicalId.parse(identity)?.let { it.pack to it.key }
    }

    /** Les packs qui portent aujourd'hui ce que [slug] portait : ses successeurs, lui-même sinon ; vide hors forme. */
    fun successorsOf(slug: String): List<String> = if (!isSlug(slug)) emptyList() else packs[slug]?.successors ?: listOf(slug)

    private fun item(catalogueId: String): Pair<String, String>? = items[catalogueId]?.let(::address)

    private fun packReference(address: Pair<String, String>): Pair<String, String>? {
        val alias = packs[address.first] ?: return address
        return item("${alias.dir}.${address.second}")
    }

    companion object {
        private const val CATALOGUE_TEMPLATE = "cat."
        private const val PACK_TEMPLATE = "pack."
        private const val MEE_TEMPLATE = "mee."
        private val MEE_DIRS = listOf("mee", "meo", "mee-et-meo")

        /** Lit une table servie ; `null` si elle n'a pas sa forme. Une entrée mal formée s'écarte seule. */
        fun parse(json: JsonElement): StickerPackAliases? {
            val root = json as? JsonObject ?: return null
            val version = (root["version"] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
            val publisher = (root["publisher"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            val packs = root["packs"] as? JsonObject
            val items = root["items"] as? JsonObject
            if (version != 1.0 || publisher == null || packs == null || items == null) return null
            return StickerPackAliases(
                publisher = publisher,
                packs = packs.mapNotNull { (slug, value) -> pack(slug, value)?.let { slug to it } }.toMap(),
                items = items.mapNotNull { (id, value) ->
                    val target = (value as? JsonPrimitive)?.takeIf { it.isString }?.content
                    if (target != null && address(target) != null) id to target else null
                }.toMap(),
            )
        }

        private fun pack(slug: String, value: JsonElement): Pack? {
            if (!isSlug(slug)) return null
            val alias = value as? JsonObject ?: return null
            val dir = (alias["dir"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
            val successors = (alias["successors"] as? JsonArray ?: return null)
                .mapNotNull { (it as? JsonPrimitive)?.takeIf { primitive -> primitive.isString }?.content }
                .filter(::isSlug)
            return if (successors.isEmpty()) null else Pack(dir, successors)
        }

        internal fun address(identity: String): Pair<String, String>? {
            val parts = identity.split("/")
            if (parts.size != 2 || !isSlug(parts[0]) || !isSegment(parts[1], 1, 48)) return null
            return parts[0] to parts[1]
        }

        internal fun isSlug(value: String): Boolean = isSegment(value, 1, 32)

        /** `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`, entre [min] et [max] caractères. */
        internal fun isSegment(value: String, min: Int, max: Int): Boolean =
            value.length in min..max &&
                value.all { it in 'a'..'z' || it in '0'..'9' || it == '-' } &&
                value.first() != '-' && value.last() != '-'
    }
}
