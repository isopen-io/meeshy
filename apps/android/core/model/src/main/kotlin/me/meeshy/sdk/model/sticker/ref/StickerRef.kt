package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/**
 * **La référence d'un sticker (#23141, #23225)** — `StickerRef` de `packages/shared/types/sticker-ref.ts` : ce
 * qu'un message, une scène ou une réaction transporte d'un sticker, jamais l'image, l'ADRESSE d'un item.
 *
 * - [PackStickerRef] : un item d'une VERSION publiée d'un pack, Meeshy ou tiers ;
 * - [UserStickerRef] : un sticker de la bibliothèque d'un compte, par son identifiant opaque ;
 * - [EmojiStickerRef] : un emoji dessiné par le système, par ses points de code ;
 * - [ProviderMediaRef] : un média d'un fournisseur qui garde ses fichiers (KLIPY).
 *
 * La lecture ([read]) COPIE champ par champ : une empreinte, une URL, un `customer_id` ou toute autre clé reste
 * dehors, et [toJson] n'écrit que la copie. Miroir de `StickerReference` du SDK iOS ; les deux rejouent les
 * vecteurs de `packages/shared/fixtures/sticker-ref/`.
 */
sealed interface StickerRef {

    /**
     * L'identité stable d'un ITEM, pour les favoris, les récents et la recherche : `<pack>/<clé>`, `user/<id>`,
     * `emoji/<clé sans sélecteur de présentation>` ou `<fournisseur>/<média>/<slug>`. La version, la variante et
     * les textes n'en font pas partie.
     */
    val identity: String

    /** La référence telle qu'elle voyage : les seuls champs du contrat. */
    fun toJson(): JsonObject

    companion object {
        /** La référence lue dans une valeur reçue (fil, base, charge déchiffrée), ou `null`. */
        fun read(input: JsonElement?): StickerRef? {
            val fields = input as? JsonObject ?: return null
            return when (fields.string("kind")) {
                "pack" -> PackStickerRef.read(fields)
                "user" -> UserStickerRef.read(fields)
                "emoji" -> EmojiStickerRef.read(fields)
                "provider" -> ProviderMediaRef.read(fields)
                else -> null
            }
        }
    }
}

/** Un item d'une version publiée d'un pack. `lang` : la variante que l'expéditeur a vue ; `slots` : les textes de ses zones. */
@ConsistentCopyVisibility
data class PackStickerRef private constructor(
    val pack: String,
    val rev: Int,
    val key: String,
    val alt: String,
    val lang: String?,
    val slots: Map<String, String>,
) : StickerRef {

    override val identity: String get() = "$pack/$key"

    override fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("kind", JsonPrimitive("pack"))
            put("pack", JsonPrimitive(pack))
            put("rev", JsonPrimitive(rev))
            put("key", JsonPrimitive(key))
            put("alt", JsonPrimitive(alt))
            lang?.let { put("lang", JsonPrimitive(it)) }
            if (slots.isNotEmpty()) put("slots", JsonObject(slots.mapValues { JsonPrimitive(it.value) }))
        },
    )

    companion object {
        /** La référence d'un item, si la lecture l'accepte telle quelle. */
        fun of(pack: String, rev: Int, key: String, alt: String, lang: String? = null, slots: Map<String, String> = emptyMap()): PackStickerRef? =
            read(
                JsonObject(
                    buildMap {
                        put("pack", JsonPrimitive(pack))
                        put("rev", JsonPrimitive(rev))
                        put("key", JsonPrimitive(key))
                        put("alt", JsonPrimitive(alt))
                        put("slots", JsonObject(slots.mapValues { JsonPrimitive(it.value) }))
                        lang?.let { put("lang", JsonPrimitive(it)) }
                    },
                ),
            )

        internal fun read(fields: JsonObject): PackStickerRef? {
            val pack = fields.string("pack")?.takeIf(::isPackSlug) ?: return null
            val rev = fields["rev"].integer(1..StickerRefLimits.MAX_REV) ?: return null
            val key = fields.string("key")?.takeIf(StickerRefPattern::isItemKey) ?: return null
            val alt = fields.string("alt")
                ?.takeIf { StickerTextLaw.isFilledStickerText(it, StickerRefLimits.MAX_ALT_LENGTH) } ?: return null
            val lang = language(fields["lang"]) ?: return null
            val slots = slots(fields["slots"]) ?: return null
            return PackStickerRef(pack, rev, key, alt, lang.value, slots)
        }

        private fun isPackSlug(slug: String): Boolean =
            slug.length <= StickerRefLimits.MAX_PACK_SLUG_LENGTH && StickerRefPattern.isSlug(slug) &&
                slug !in StickerRefLimits.REFERENCE_NAMESPACES

        /** Absente ou nulle ⇒ `Present(null)` ; illisible ⇒ `null`. */
        private fun language(value: JsonElement?): Present<String?>? = when {
            value == null || value is JsonNull -> Present(null)
            value is JsonPrimitive && value.isString && StickerRefPattern.isLanguage(value.content) -> Present(value.content)
            else -> null
        }

        /** Les textes se lisent clé par clé : au plus `MAX_SLOTS`, chacun sous un nom de zone et rempli. */
        private fun slots(value: JsonElement?): Map<String, String>? {
            if (value == null || value is JsonNull) return emptyMap()
            val entries = value as? JsonObject ?: return null
            if (entries.size > StickerRefLimits.MAX_SLOTS) return null
            return entries.mapValues { (name, text) ->
                val shown = (text as? JsonPrimitive)?.takeIf { it.isString }?.content
                if (!StickerRefPattern.isSlotName(name) || shown == null ||
                    !StickerTextLaw.isFilledStickerText(shown, StickerRefLimits.MAX_SLOT_TEXT_LENGTH)
                ) return null
                shown
            }
        }
    }
}

/** Un sticker de la bibliothèque d'un compte (fait main, clavier, autre app). */
@ConsistentCopyVisibility
data class UserStickerRef private constructor(val id: String, val alt: String) : StickerRef {

    override val identity: String get() = "user/$id"

    override fun toJson(): JsonObject = JsonObject(
        mapOf("kind" to JsonPrimitive("user"), "id" to JsonPrimitive(id), "alt" to JsonPrimitive(alt)),
    )

    companion object {
        fun of(id: String, alt: String): UserStickerRef? =
            read(JsonObject(mapOf("id" to JsonPrimitive(id), "alt" to JsonPrimitive(alt))))

        internal fun read(fields: JsonObject): UserStickerRef? {
            val id = fields.string("id")?.takeIf { StickerRefPattern.isLowerHex(it, StickerRefLimits.USER_ID_LENGTH) } ?: return null
            val alt = fields.string("alt")
                ?.takeIf { StickerTextLaw.isFilledStickerText(it, StickerRefLimits.MAX_ALT_LENGTH) } ?: return null
            return UserStickerRef(id, alt)
        }
    }
}

/** Un emoji, dessiné par le système. Sa clé est la loi de [EmojiStickerKey]. */
@ConsistentCopyVisibility
data class EmojiStickerRef private constructor(val key: String) : StickerRef {

    /** Le glyphe que la clé désigne. */
    val glyph: String get() = EmojiStickerKey.glyphForKey(key).orEmpty()

    override val identity: String get() = "emoji/${EmojiStickerKey.identityKey(key)}"

    override fun toJson(): JsonObject = JsonObject(mapOf("kind" to JsonPrimitive("emoji"), "key" to JsonPrimitive(key)))

    companion object {
        fun ofKey(key: String): EmojiStickerRef? = EmojiStickerKey.glyphForKey(key)?.let { EmojiStickerRef(key) }

        fun ofGlyph(glyph: String): EmojiStickerRef? = EmojiStickerKey.keyForGlyph(glyph)?.let(::EmojiStickerRef)

        internal fun read(fields: JsonObject): EmojiStickerRef? = fields.string("key")?.let(::ofKey)
    }
}

/** Les fournisseurs dont un média voyage par référence ; chacun est un nom réservé qu'aucun pack ne prend. */
enum class StickerProvider(val wire: String) {
    KLIPY("klipy");

    companion object {
        fun of(wire: String): StickerProvider? = entries.firstOrNull { it.wire == wire }
    }
}

enum class StickerProviderMedia(val wire: String) {
    GIF("gif"),
    STICKER("sticker");

    companion object {
        fun of(wire: String): StickerProviderMedia? = entries.firstOrNull { it.wire == wire }
    }
}

/**
 * Un média d'un fournisseur qui garde ses fichiers : chaque destinataire le résout lui-même. Un panneau le construit
 * par [fromSource], qui normalise ce que sert le fournisseur au lieu de le perdre.
 */
@ConsistentCopyVisibility
data class ProviderMediaRef private constructor(
    val provider: StickerProvider,
    val media: StickerProviderMedia,
    val slug: String,
    val title: String,
    val width: Int,
    val height: Int,
) : StickerRef {

    override val identity: String get() = "${provider.wire}/${media.wire}/$slug"

    override fun toJson(): JsonObject = JsonObject(
        mapOf(
            "kind" to JsonPrimitive("provider"),
            "provider" to JsonPrimitive(provider.wire),
            "media" to JsonPrimitive(media.wire),
            "slug" to JsonPrimitive(slug),
            "title" to JsonPrimitive(title),
            "width" to JsonPrimitive(width),
            "height" to JsonPrimitive(height),
        ),
    )

    companion object {
        /**
         * La référence qu'un panneau envoie pour un média de fournisseur — `providerMediaRef` du shared —, ou `null` :
         * ce média ne s'envoie pas. Le slug ne se réécrit jamais ; le titre se normalise ; des dimensions plus grandes
         * que la borne s'y ramènent, proportions gardées.
         */
        fun fromSource(source: ProviderMediaSource): ProviderMediaRef? {
            val edges = ProviderMediaEdges.of(source.width, source.height) ?: return null
            return read(
                JsonObject(
                    mapOf(
                        "provider" to JsonPrimitive(source.provider),
                        "media" to JsonPrimitive(source.media),
                        "slug" to JsonPrimitive(source.slug),
                        "title" to JsonPrimitive(ProviderMediaTitle.normalized(source.title)),
                        "width" to JsonPrimitive(edges.width),
                        "height" to JsonPrimitive(edges.height),
                    ),
                ),
            )
        }

        internal fun read(fields: JsonObject): ProviderMediaRef? {
            val edges = 1..StickerRefLimits.MAX_PROVIDER_EDGE
            val provider = fields.string("provider")?.let(StickerProvider::of) ?: return null
            val media = fields.string("media")?.let(StickerProviderMedia::of) ?: return null
            val slug = fields.string("slug")?.takeIf(StickerRefPattern::isProviderSlug) ?: return null
            val title = fields.string("title")
                ?.takeIf { StickerTextLaw.isStickerText(it, StickerRefLimits.MAX_PROVIDER_TITLE_LENGTH) } ?: return null
            val width = fields["width"].integer(edges) ?: return null
            val height = fields["height"].integer(edges) ?: return null
            return ProviderMediaRef(provider, media, slug, title, width, height)
        }
    }
}

/** Une valeur lue, même nulle : distingue « absente » de « illisible ». */
internal data class Present<T>(val value: T)

/** Le texte d'un champ, s'il est une chaîne JSON. */
internal fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

/** Le plus grand entier qu'un double porte sans perte (`Number.MAX_SAFE_INTEGER`). */
private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0

/** Un entier sûr de `range`, comme `z.int()` puis ses bornes l'admettent : un nombre JSON, jamais une chaîne. */
internal fun JsonElement?.integer(range: IntRange): Int? {
    val primitive = this as? JsonPrimitive ?: return null
    if (primitive.isString || primitive is JsonNull) return null
    val number = primitive.doubleOrNull ?: return null
    if (!number.isFinite() || number != kotlin.math.truncate(number) || kotlin.math.abs(number) > MAX_SAFE_INTEGER) return null
    val whole = number.toLong()
    return if (whole in range.first.toLong()..range.last.toLong()) whole.toInt() else null
}
