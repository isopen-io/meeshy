package me.meeshy.sdk.net

import me.meeshy.sdk.model.auth.AccountDeletedSignal
import okhttp3.Interceptor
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
 * Garde dans [memory] le dernier corps servi de chaque lecture de [KeptReads] avec son `ETag`, le renvoie en
 * `If-None-Match`, et rend le corps gardé quand la passerelle répond 304 : l'appelant reçoit la même réponse qu'avant, sans
 * son transport.
 *
 * La passerelle juge CHAQUE lecture, rien n'est donc servi plus vieux que ce qu'elle confirme. Le corps d'un lecteur ne
 * sert jamais à un autre : un changement de lecteur ([readerOf]) vide tout, et la clé porte le reste de ce qui personnalise
 * la réponse (capacités annoncées, langue).
 *
 * Les en-têtes sont ceux de la réponse NEUVE, le corps est l'ancien : l'identifiant d'une page de fil se lit donc dans
 * `X-Feed-Request-Id`, jamais dans le `meta.feedRequestId` d'un corps gardé.
 */
internal class KeptReadInterceptor(private val memory: KeptReadMemory) : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (!KeptReads.covers(request)) return chain.proceed(request)
        val reader = readerOf(request)
        val key = keyOf(request)
        val known = memory.lookup(reader, key)
        val answer = chain.proceed(if (known == null) request else request.newBuilder().header("If-None-Match", known.etag).build())
        if (known != null && answer.code == NOT_MODIFIED) {
            answer.close()
            return answer.newBuilder().code(OK).message("OK").body(known.body.toResponseBody(known.type)).build()
        }
        val etag = answer.header("ETag")
        val body = answer.body
        if (answer.code != OK || etag == null || body == null) return answer
        val served = KeptReadMemory.Kept(etag, body.contentType(), body.bytes())
        memory.keep(reader, key, served)
        return answer.newBuilder().body(served.body.toResponseBody(served.type)).build()
    }

    /**
     * Au nom de qui la requête part : le COMPTE de son jeton, donc le même lecteur avant et après un renouvellement. Il se
     * lit dans la requête, jamais dans le porte-jetons, qui a pu changer de compte pendant le vol. Un invité, un visiteur ou
     * un jeton qui ne nomme aucun compte restent chacun à leur propre jeton.
     */
    private fun readerOf(request: Request): String =
        AccountDeletedSignal.ownerOfJwt(request.header(RequestCredential.AUTHORIZATION))
            ?: CREDENTIAL_HEADERS.joinToString("\n") { request.header(it).orEmpty() }

    private fun keyOf(request: Request): String = (VARYING_HEADERS.map { request.header(it).orEmpty() } + request.url.toString()).joinToString("\n")

    private companion object {
        const val OK = 200
        const val NOT_MODIFIED = 304
        val CREDENTIAL_HEADERS = listOf(RequestCredential.AUTHORIZATION, RequestCredential.SESSION_TOKEN)
        val VARYING_HEADERS = listOf("X-Canvas-Caps", "X-Meeshy-Capabilities", "X-Device-Locale")
    }
}
