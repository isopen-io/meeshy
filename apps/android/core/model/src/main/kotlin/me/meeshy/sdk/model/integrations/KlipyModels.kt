package me.meeshy.sdk.model.integrations

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.sdk.model.sticker.ref.ProviderMediaSource
import me.meeshy.sdk.model.sticker.ref.StickerProvider
import me.meeshy.sdk.model.sticker.ref.StickerProviderMedia
import me.meeshy.sdk.model.sticker.ref.StickerRefPattern

/** GIF ou sticker : KLIPY range les deux sous des chemins jumeaux. */
enum class KlipyKind(val path: String, val media: StickerProviderMedia) {
    GIFS("gifs", StickerProviderMedia.GIF),
    STICKERS("stickers", StickerProviderMedia.STICKER),
    ;

    companion object {
        fun of(media: StickerProviderMedia): KlipyKind = entries.first { it.media == media }
    }
}

/** Un rendu servi par le CDN de KLIPY, chargé tel quel : l'adresse n'est jamais réécrite. */
data class KlipyRendition(val url: String, val width: Int, val height: Int)

/** Un GIF ou un sticker : l'aperçu animé pour la grille et la bulle, le rendu entier pour ses dimensions. */
data class KlipyMedia(
    val slug: String,
    val kind: KlipyKind,
    val title: String,
    val preview: KlipyRendition,
    val full: KlipyRendition,
) {
    /** Ce qu'un envoi emporte : slug, titre, dimensions — ni adresse, ni fichier, ni `customer_id`. `null` : ne s'envoie pas. */
    val reference: ProviderMediaRef?
        get() = ProviderMediaRef.fromSource(
            ProviderMediaSource(StickerProvider.KLIPY.wire, kind.media.wire, slug, title, full.width, full.height),
        )
}

data class KlipyPage(val items: List<KlipyMedia>, val page: Int, val hasNext: Boolean)

/**
 * **La lecture de ce que KLIPY sert** (miroir de `KlipyDecoding` d'iOS) : une publicité, un élément malformé, sans rendu
 * https du CDN de KLIPY, ou dont le slug ne pourrait pas partir en référence est écarté ; les autres gardent leur ordre.
 */
object KlipyDecoding {
    private val PREVIEW_ORDER = listOf("sm" to "webp", "sm" to "gif", "xs" to "webp", "xs" to "gif", "md" to "webp", "md" to "gif")
    private val FULL_ORDER = listOf("md" to "gif", "hd" to "gif", "sm" to "gif")
    private const val MAX_TITLE = 300

    /** `null` : la réponse n'a pas la forme d'une page. */
    fun page(body: String, kind: KlipyKind, requested: Int): KlipyPage? {
        val data = envelope(body) as? JsonObject ?: return null
        val items = data["data"] as? JsonArray ?: return null
        return KlipyPage(
            items = items.mapNotNull { media(it, kind) },
            page = (data["current_page"] as? JsonPrimitive)?.intOrNull ?: requested,
            hasNext = (data["has_next"] as? JsonPrimitive)?.booleanOrNull ?: false,
        )
    }

    /** La réponse de `items?slugs=`, dont la liste est sous `data.data` ou directement sous `data`. */
    fun items(body: String, kind: KlipyKind): List<KlipyMedia>? {
        val data = envelope(body)
        val items = data as? JsonArray ?: (data as? JsonObject)?.get("data") as? JsonArray ?: return null
        return items.mapNotNull { media(it, kind) }
    }

    /** Le slug s'écrit dans un chemin et voyage dans une référence : il suit la grammaire des références. */
    fun isServableSlug(slug: String): Boolean = StickerRefPattern.isProviderSlug(slug)

    /** Seul le CDN de KLIPY, en https, est chargé par l'appareil. */
    fun isKlipyMedia(url: String): Boolean {
        val address = try {
            URI(url)
        } catch (_: URISyntaxException) {
            return false
        }
        val host = address.host?.lowercase(Locale.ROOT) ?: return false
        return address.scheme == "https" && (host == "klipy.com" || host.endsWith(".klipy.com"))
    }

    private fun envelope(body: String): JsonElement? = try {
        (Json.parseToJsonElement(body) as? JsonObject)?.get("data")
    } catch (_: SerializationException) {
        null
    }

    private fun media(element: JsonElement, kind: KlipyKind): KlipyMedia? {
        val item = element as? JsonObject ?: return null
        val slug = item.text("slug")?.takeIf(::isServableSlug) ?: return null
        val title = item.text("title").orEmpty()
        if (item.text("type") == "ad" || title.length > MAX_TITLE) return null
        val sizes = item["file"] as? JsonObject ?: item["files"] as? JsonObject ?: return null
        val preview = first(sizes, PREVIEW_ORDER) ?: return null
        val full = first(sizes, FULL_ORDER) ?: return null
        return KlipyMedia(slug, kind, title.trim(), preview, full)
    }

    private fun first(sizes: JsonObject, order: List<Pair<String, String>>): KlipyRendition? = order.firstNotNullOfOrNull { (size, format) ->
        val raw = (sizes[size] as? JsonObject)?.get(format) as? JsonObject
        val url = raw?.text("url")?.takeIf(::isKlipyMedia)
        val width = raw?.edge("width")
        val height = raw?.edge("height")
        if (url != null && width != null && height != null) KlipyRendition(url, width, height) else null
    }

    private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.edge(key: String): Int? =
        (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull?.takeIf { it >= 1 }?.toInt()
}
