package me.meeshy.sdk.net

import okhttp3.Interceptor
import okhttp3.MediaType
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody

/**
 * Les lectures que l'application refait telles quelles (#26655) : la première page du fil et des commentaires à chaque
 * reconnexion, un post rouvert, les paquets de stickers à chaque ouverture du panneau. La passerelle sait répondre 304 à
 * toutes ses lectures : encore faut-il lui rendre le validateur, et avoir gardé le corps qu'il désigne.
 */
internal object KeptReads {
    private val identifier = Regex("[0-9a-fA-F]{24}")

    fun covers(request: Request): Boolean {
        if (request.method != "GET" || request.header("If-None-Match") != null) return false
        val url = request.url
        if (url.queryParameter("cursor") != null) return false
        val path = url.pathSegments.dropWhile { it != "posts" && it != "sticker-packs" }
        return when (path.firstOrNull()) {
            "posts" -> path.drop(1).let { it == listOf("feed") || (it.firstOrNull()?.matches(identifier) == true && it.drop(1) in postReads) }
            "sticker-packs" -> path.drop(1).let { it.isEmpty() || it == listOf("installed") }
            else -> false
        }
    }

    private val postReads = listOf(emptyList(), listOf("comments"))
}

/**
 * Garde en mémoire le dernier corps servi de chaque lecture de [KeptReads] avec son `ETag`, le renvoie en `If-None-Match`,
 * et rend le corps gardé quand la passerelle répond 304 : l'appelant reçoit la même réponse qu'avant, sans son transport.
 *
 * La passerelle juge CHAQUE lecture, rien n'est donc servi plus vieux que ce qu'elle confirme. Le corps d'une identité ne
 * sert jamais à une autre : la clé porte ce qui le personnalise (jeton, session, capacités annoncées, langue), et un
 * changement de jeton vide tout. Le total gardé est borné, les plus anciens sortent d'abord ; rien ne va sur le disque.
 *
 * Les en-têtes sont ceux de la réponse NEUVE, le corps est l'ancien : l'identifiant d'une page de fil se lit donc dans
 * `X-Feed-Request-Id`, jamais dans le `meta.feedRequestId` d'un corps gardé.
 */
internal class KeptReadInterceptor(private val capacityBytes: Int = CAPACITY_BYTES) : Interceptor {

    private class Kept(val etag: String, val type: MediaType?, val body: ByteArray)

    private val kept = LinkedHashMap<String, Kept>(16, 0.75f, true)
    private var identity: String? = null
    private var held = 0

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (!KeptReads.covers(request)) return chain.proceed(request)
        val reader = identityOf(request)
        val key = keyOf(request)
        val known = lookup(reader, key)
        val answer = chain.proceed(if (known == null) request else request.newBuilder().header("If-None-Match", known.etag).build())
        if (known != null && answer.code == NOT_MODIFIED) {
            answer.close()
            return answer.newBuilder().code(OK).message("OK").body(known.body.toResponseBody(known.type)).build()
        }
        val etag = answer.header("ETag")
        val body = answer.body
        if (answer.code != OK || etag == null || body == null) return answer
        val served = Kept(etag, body.contentType(), body.bytes())
        keep(reader, key, served)
        return answer.newBuilder().body(served.body.toResponseBody(served.type)).build()
    }

    @Synchronized
    private fun lookup(reader: String, key: String): Kept? {
        if (identity != reader) {
            kept.clear()
            held = 0
            identity = reader
        }
        return kept[key]
    }

    @Synchronized
    private fun keep(reader: String, key: String, served: Kept) {
        if (identity != reader) return
        kept.remove(key)?.let { held -= it.body.size }
        if (served.body.size > capacityBytes / 2) return
        kept[key] = served
        held += served.body.size
        val oldest = kept.entries.iterator()
        while (held > capacityBytes && oldest.hasNext()) {
            held -= oldest.next().value.body.size
            oldest.remove()
        }
    }

    private fun identityOf(request: Request): String = IDENTITY_HEADERS.joinToString("\n") { request.header(it).orEmpty() }

    private fun keyOf(request: Request): String = (VARYING_HEADERS.map { request.header(it).orEmpty() } + request.url.toString()).joinToString("\n")

    private companion object {
        const val OK = 200
        const val NOT_MODIFIED = 304
        const val CAPACITY_BYTES = 1_500_000
        val IDENTITY_HEADERS = listOf("Authorization", "X-Session-Token")
        val VARYING_HEADERS = listOf("X-Canvas-Caps", "X-Meeshy-Capabilities", "X-Device-Locale")
    }
}
