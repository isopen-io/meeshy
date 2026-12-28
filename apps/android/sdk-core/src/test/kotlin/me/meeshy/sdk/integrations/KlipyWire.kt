package me.meeshy.sdk.integrations

import java.io.IOException
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.integrations.KlipyRendition

internal const val KLIPY_KEY = "abcdefghijklmnop_0123"

internal fun klipyItem(slug: String, extra: String = "", cdn: String = "https://static.klipy.com"): String =
    """{"id":1,"slug":"$slug","title":"Titre $slug",$extra"file":{""" +
        """"sm":{"webp":{"url":"$cdn/$slug-sm.webp","width":220,"height":160}},""" +
        """"md":{"gif":{"url":"$cdn/$slug-md.gif","width":480,"height":350}}}}"""

internal fun klipyPage(vararg items: String, hasNext: Boolean = true): String =
    """{"result":true,"data":{"data":[${items.joinToString(",")}],"current_page":2,"per_page":24,"has_next":$hasNext}}"""

internal fun klipyMedia(slug: String, kind: KlipyKind = KlipyKind.GIFS, cdn: String = "https://static.klipy.com"): KlipyMedia =
    KlipyMedia(slug, kind, "Titre $slug", KlipyRendition("$cdn/$slug-sm.webp", 220, 160), KlipyRendition("$cdn/$slug-md.gif", 480, 350))

/** Le fournisseur des témoins : rien ne sort de la machine. */
internal class KlipyWire(var body: String = "", var status: Int = 200, var isCut: Boolean = false) : KlipyTransport {
    val sent = mutableListOf<KlipyRequest>()

    override suspend fun send(request: KlipyRequest): KlipyReply {
        sent += request
        if (isCut) throw IOException("coupé")
        return KlipyReply(status, body.encodeToByteArray())
    }
}
