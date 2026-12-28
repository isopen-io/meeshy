package me.meeshy.sdk.net

import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody

/**
 * Les lectures que l'application refait telles quelles (#26655) : la première page du fil et des commentaires à chaque
 * reconnexion, un post rouvert, les paquets de stickers à chaque ouverture du panneau, les états de mes proches et la première
 * page des notifications (avec leurs compteurs) à chaque branchement, mon profil de session. La passerelle sait répondre 304 à
 * toutes ses lectures : encore faut-il lui rendre le validateur, et avoir gardé le corps qu'il désigne.
 */
internal object KeptReads {
    private val identifier = Regex("[0-9a-fA-F]{24}")

    fun covers(request: Request): Boolean {
        if (request.method != "GET" || request.header("If-None-Match") != null) return false
        val url = request.url
        if (url.queryParameter("cursor") != null) return false
        val path = keptPath(request)
        return when (path.firstOrNull()) {
            "posts" -> path.drop(1).let { it == listOf("feed") || (it.firstOrNull()?.matches(identifier) == true && it.drop(1) in postReads) }
            "sticker-packs" -> path.drop(1).let { it.isEmpty() || it == listOf("installed") }
            "relations" -> path.drop(1) == listOf("states")
            "notifications" -> path.drop(1).let { it.isEmpty() || it == listOf("counts") }
            "auth" -> path.drop(1) == listOf("me")
            else -> false
        }
    }

    /** Où sont mes proches, ce que disent mes notifications et mon profil restent en mémoire : aucun nouveau rangement sur l'appareil. */
    fun staysInMemory(request: Request): Boolean = keptPath(request).firstOrNull() in memoryOnly

    private fun keptPath(request: Request): List<String> = request.url.pathSegments.dropWhile { it !in families }

    private val memoryOnly = setOf("relations", "notifications", "auth")
    private val families = setOf("posts", "sticker-packs") + memoryOnly

    private val postReads = listOf(emptyList(), listOf("comments"))

    /** Une publication à lecture comptée ou voilée ne va jamais sur le disque : son droit de lecture se dépense en ligne. */
    fun mayRestOnDisk(body: ByteArray): Boolean = body.toString(Charsets.UTF_8).let { text -> guardedMarks.none { it.containsMatchIn(text) } }

    private val guardedMarks = listOf(
        Regex("\"referenceAccess\"\\s*:\\s*[^n\\s]"),
        Regex("\"(copiesEphemeralSource|isViewOnce|isBlurred|isEncrypted)\"\\s*:\\s*true"),
    )
}

/**
 * Garde en mémoire le dernier corps servi de chaque lecture de [KeptReads] avec son `ETag`, le renvoie en `If-None-Match`,
 * et rend le corps gardé quand la passerelle répond 304 : l'appelant reçoit la même réponse qu'avant, sans son transport.
 *
 * La passerelle juge CHAQUE lecture, rien n'est donc servi plus vieux que ce qu'elle confirme. Le corps d'une identité ne
 * sert jamais à une autre : la clé porte ce qui le personnalise (jeton, session, capacités annoncées, langue), et un
 * changement de jeton vide tout. Le total gardé est borné, les plus anciens sortent d'abord.
 *
 * Après un redémarrage, le corps se retrouve sur le [KeptReadShelf] du compte connecté (chiffré, borné, vidé avec le compte) :
 * la première lecture repart avec son validateur au lieu de tout reprendre. Un visiteur et une publication protégée n'y vont
 * jamais, et aucun jeton n'y est écrit.
 *
 * Les en-têtes sont ceux de la réponse NEUVE, le corps est l'ancien : l'identifiant d'une page de fil se lit donc dans
 * `X-Feed-Request-Id`, jamais dans le `meta.feedRequestId` d'un corps gardé.
 */
internal class KeptReadInterceptor(
    private val capacityBytes: Int = CAPACITY_BYTES,
    private val shelf: () -> KeptReadShelf = { KeptReadShelf.NONE },
) : Interceptor {

    private val kept = LinkedHashMap<String, KeptBody>(16, 0.75f, true)
    private var identity: String? = null
    private var held = 0

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (!KeptReads.covers(request)) return chain.proceed(request)
        val reader = identityOf(request)
        val key = keyOf(request)
        val disk = if (request.header(ACCOUNT_HEADER) == null || KeptReads.staysInMemory(request)) null else shelf().reader()
        val known = lookup(reader, key) ?: disk?.load(key)?.also { keep(reader, key, it) }
        val answer = chain.proceed(if (known == null) request else request.newBuilder().header("If-None-Match", known.etag).build())
        if (known != null && answer.code == NOT_MODIFIED) {
            answer.close()
            return answer.newBuilder().code(OK).message("OK").body(known.toResponseBody()).build()
        }
        val etag = answer.header("ETag")
        val body = answer.body
        if (answer.code in GONE) disk?.drop(key)
        if (answer.code != OK || etag == null || body == null) return answer
        val served = KeptBody(etag, body.contentType()?.toString(), body.bytes())
        keep(reader, key, served)
        disk?.rest(key, served)
        return answer.newBuilder().body(served.toResponseBody()).build()
    }

    private fun KeptReadShelf.Reader.rest(key: String, served: KeptBody) =
        if (served.bytes.size <= capacityBytes / 2 && KeptReads.mayRestOnDisk(served.bytes)) save(key, served) else drop(key)

    private fun KeptBody.toResponseBody(): ResponseBody = bytes.toResponseBody(type?.toMediaTypeOrNull())

    @Synchronized
    private fun lookup(reader: String, key: String): KeptBody? {
        if (identity != reader) {
            kept.clear()
            held = 0
            identity = reader
        }
        return kept[key]
    }

    @Synchronized
    private fun keep(reader: String, key: String, served: KeptBody) {
        if (identity != reader) return
        kept.remove(key)?.let { held -= it.bytes.size }
        if (served.bytes.size > capacityBytes / 2) return
        kept[key] = served
        held += served.bytes.size
        val oldest = kept.entries.iterator()
        while (held > capacityBytes && oldest.hasNext()) {
            held -= oldest.next().value.bytes.size
            oldest.remove()
        }
    }

    private fun identityOf(request: Request): String = IDENTITY_HEADERS.joinToString("\n") { request.header(it).orEmpty() }

    private fun keyOf(request: Request): String = (VARYING_HEADERS.map { request.header(it).orEmpty() } + request.url.toString()).joinToString("\n")

    private companion object {
        const val OK = 200
        const val NOT_MODIFIED = 304
        const val CAPACITY_BYTES = 1_500_000
        /** Le contenu n'existe plus, ou n'est plus servi à ce compte. */
        val GONE = setOf(403, 404, 410)
        const val ACCOUNT_HEADER = "Authorization"
        val IDENTITY_HEADERS = listOf(ACCOUNT_HEADER, "X-Session-Token")
        val VARYING_HEADERS = listOf("X-Canvas-Caps", "X-Meeshy-Capabilities", "X-Device-Locale")
    }
}
