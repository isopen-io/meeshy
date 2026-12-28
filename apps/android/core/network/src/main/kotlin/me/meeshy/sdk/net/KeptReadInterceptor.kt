package me.meeshy.sdk.net

import me.meeshy.sdk.model.auth.AccountDeletedSignal
import me.meeshy.sdk.net.routes.ApiRoutesConversations
import me.meeshy.sdk.net.routes.ApiRoutesDirectory
import me.meeshy.sdk.net.routes.ApiRoutesMe
import me.meeshy.sdk.net.routes.ApiRoutesPosts
import me.meeshy.sdk.net.routes.ApiRoutesSocial
import me.meeshy.sdk.net.routes.ApiRoutesStickerPacks
import me.meeshy.sdk.net.routes.ApiRoutesTranslationRequests
import me.meeshy.sdk.net.routes.ApiRoutesUsers
import me.meeshy.sdk.net.routes.ApiRoutesWorld
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody

/**
 * Les lectures que l'application refait telles quelles (#26655) : les pages de fil, la première comme les suivantes, à chaque
 * reconnexion ou retour ; la première page des commentaires ; un post rouvert ; les paquets de stickers à chaque ouverture du
 * panneau ; la première page des notifications, leurs compteurs et mon profil à chaque branchement
 * (#26651) ; et celles que la passerelle sert sous leur propre validateur ([validated], #26651). La passerelle sait répondre
 * 304 à toutes ses lectures : encore faut-il lui rendre le validateur, et avoir gardé le corps qu'il désigne.
 */
internal object KeptReads {
    private val apiPrefix = listOf("api", "v1")
    private val identifier = Regex("[0-9a-fA-F]{24}")
    private val postReads = listOf(emptyList(), listOf("comments"))

    private val feeds = listOf(
        ApiRoutesPosts.FEED, ApiRoutesPosts.FEED_REELS, ApiRoutesPosts.FEED_STORIES, ApiRoutesPosts.STORIES_MINE,
        ApiRoutesPosts.FEED_STATUSES, ApiRoutesPosts.FEED_STATUSES_DISCOVER, ApiRoutesPosts.BOOKMARKS,
        ApiRoutesPosts.USER_BY_USER_ID, ApiRoutesPosts.COMMUNITY_BY_COMMUNITY_ID, ApiRoutesPosts.HASHTAG_BY_TAG, ApiRoutesSocial.POSTS,
    )

    /**
     * Les listes, les fiches et les réglages qu'aucun appelant ne revalide lui-même, toutes pages comprises.
     *
     * Deux familles n'y sont pas, à dessein. Celles dont l'appelant tient déjà le validateur avec ce qu'il a enregistré : la
     * liste des conversations (à [firstOrShared] près), les liens, la fenêtre d'un fil surtout, dont le validateur tait les
     * accusés. Et la fiche d'une pièce jointe : on ne la redemande que lorsque l'adresse tenue ne répond plus, et une passerelle
     * antérieure la sert sous un validateur qui ne suit pas cette adresse.
     */
    private val validated = listOf(
        ApiRoutesDirectory.FRIEND_REQUESTS, ApiRoutesDirectory.BLOCKS, ApiRoutesDirectory.CONTACTS, ApiRoutesDirectory.PEOPLE_BY_HANDLE,
        ApiRoutesUsers.IDENTITIES, ApiRoutesUsers.BY_USER_ID_STATS, ApiRoutesConversations.BY_CONVERSATION_ID_RECEIPTS,
        ApiRoutesMe.PREFERENCES, ApiRoutesTranslationRequests.ROOT, ApiRoutesWorld.ROOT, ApiRoutesStickerPacks.ALIASES,
    )

    fun covers(request: Request): Boolean {
        if (request.method != "GET" || request.header("If-None-Match") != null) return false
        val path = pathOf(request)
        if (feeds.any { path.reads(it) } || validated.any { path.reads(it) }) return true
        if (path.reads(ApiRoutesConversations.ROOT)) return firstOrShared(request.url)
        if (request.url.queryParameter("cursor") != null) return false
        return isReopened(path)
    }

    /** Une lecture unique, ou la première page d'une liste, que l'application rouvre telle quelle. */
    private fun isReopened(path: List<String>): Boolean =
        when (path.firstOrNull()) {
            "posts" -> path.getOrNull(1)?.matches(identifier) == true && path.drop(2) in postReads
            "sticker-packs" -> path.drop(1).let { it.isEmpty() || it == listOf("installed") }
            "notifications" -> path.drop(1).let { it.isEmpty() || it == listOf("counts") }
            "auth" -> path.drop(1) == listOf("me")
            else -> false
        }

    /**
     * Ce qui se retrouve aussi après un redémarrage ([KeptReadShelf]) : la première page du fil et des commentaires, un post, les
     * paquets de stickers. Tout le reste (personnes, carnet, réglages, notifications, conversations) ne quitte pas la mémoire.
     */
    fun restsOnDisk(request: Request): Boolean {
        if (request.url.queryParameter("cursor") != null) return false
        val path = pathOf(request)
        return path.reads(ApiRoutesPosts.FEED) || (path.firstOrNull() in onDisk && isReopened(path))
    }

    private val onDisk = setOf("posts", "sticker-packs")

    /** Une publication à lecture comptée ou voilée ne va jamais sur le disque : son droit de lecture se dépense en ligne. */
    fun mayRestOnDisk(body: ByteArray): Boolean = body.toString(Charsets.UTF_8).let { text -> guardedMarks.none { it.containsMatchIn(text) } }

    private val guardedMarks = listOf(
        Regex("\"referenceAccess\"\\s*:\\s*[^n\\s]"),
        Regex("\"(copiesEphemeralSource|isViewOnce|isBlurred|isEncrypted)\"\\s*:\\s*true"),
    )

    /**
     * Ce qui se garde de la liste des conversations : celles partagées avec une personne, et la première page quand son lecteur
     * n'a pas de validateur à rendre (la feuille de partage à chaque ouverture, le balayage d'une liste de plusieurs pages). Les
     * pages suivantes et les différences (`updatedSince`, neuves à chaque lecture) prendraient la place de ce qui se relit.
     */
    private fun firstOrShared(url: HttpUrl): Boolean =
        url.queryParameter("withUserId") != null || (url.queryParameter("offset") == "0" && url.queryParameter("updatedSince") == null)

    /**
     * Les pages que la passerelle nomme d'un identifiant tiré au hasard. Celle qui le pose en en-tête le laisse hors de l'`ETag` ;
     * une passerelle antérieure le hache avec le corps, et son validateur ne revient jamais : la page n'est pas à garder.
     */
    fun namesItsPages(request: Request): Boolean =
        pathOf(request).let { it.reads(ApiRoutesSocial.POSTS) || it.reads(ApiRoutesPosts.HASHTAG_BY_TAG) }

    private fun pathOf(request: Request): List<String> = request.url.pathSegments.let { if (it.take(2) == apiPrefix) it.drop(2) else it }

    /** Ce chemin est-il celui de [route], où un emplacement `{nom}` vaut n'importe quel segment ? */
    private fun List<String>.reads(route: String): Boolean =
        route.split('/').let { parts -> parts.size == size && parts.zip(this).all { (part, segment) -> part.startsWith('{') || part == segment } }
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
 * Après un redémarrage, le corps se retrouve sur le [KeptReadShelf] du compte connecté (chiffré, borné, vidé avec le compte) :
 * la première lecture repart avec son validateur au lieu de tout reprendre. Un visiteur et une publication protégée n'y vont
 * jamais, et aucun jeton n'y est écrit.
 *
 * Une réponse `no-store` (les états de mes proches : positions, santé, batterie) ne se garde nulle part, mémoire comprise.
 *
 * Les en-têtes sont ceux de la réponse NEUVE, le corps est l'ancien, à un champ près : l'identifiant d'une page de fil désigne
 * SA lecture, il vient de `X-Feed-Request-Id` et prend dans le corps gardé la place de celui d'avant, comme sur le web et iOS.
 */
internal class KeptReadInterceptor(
    private val memory: KeptReadMemory,
    private val shelf: () -> KeptReadShelf = { KeptReadShelf.NONE },
) : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (!KeptReads.covers(request)) return chain.proceed(request)
        val reader = readerOf(request)
        val key = keyOf(request)
        val disk = if (request.header(RequestCredential.AUTHORIZATION) == null || !KeptReads.restsOnDisk(request)) null else shelf().reader()
        val known = memory.lookup(reader, key) ?: disk?.load(key)?.also { memory.keep(reader, key, it) }
        val answer = chain.proceed(if (known == null) request else request.newBuilder().header("If-None-Match", known.etag).build())
        val pageId = answer.header(PAGE_ID)?.ifEmpty { null }
        if (known != null && answer.code == NOT_MODIFIED) {
            answer.close()
            return answer.newBuilder().code(OK).message("OK").body(known.toResponseBody(pageId)).build()
        }
        val etag = answer.header("ETag")?.takeUnless { answer.cacheControl.noStore }
        val body = answer.body
        if (answer.code in GONE) disk?.drop(key)
        if (answer.code != OK || etag == null || body == null) return answer
        if (pageId == null && KeptReads.namesItsPages(request)) return answer
        val served = KeptBody(etag, body.contentType()?.toString(), body.bytes(), pageId)
        memory.keep(reader, key, served)
        disk?.rest(key, served)
        return answer.newBuilder().body(served.toResponseBody()).build()
    }

    private fun KeptReadShelf.Reader.rest(key: String, served: KeptBody) =
        if (served.bytes.size <= DISK_BODY_BYTES && KeptReads.mayRestOnDisk(served.bytes)) save(key, served) else drop(key)

    private fun KeptBody.toResponseBody(pageId: String? = null): ResponseBody = bytesNamed(pageId).toResponseBody(type?.toMediaTypeOrNull())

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
        /** L'identifiant de la page servie, seul endroit où un 304 le porte (`FEED_REQUEST_ID_HEADER` de la passerelle). */
        const val PAGE_ID = "X-Feed-Request-Id"
        const val OK = 200
        const val NOT_MODIFIED = 304
        const val DISK_BODY_BYTES = 750_000

        /** Le contenu n'existe plus, ou n'est plus servi à ce compte. */
        val GONE = setOf(403, 404, 410)
        val CREDENTIAL_HEADERS = listOf(RequestCredential.AUTHORIZATION, RequestCredential.SESSION_TOKEN)
        val VARYING_HEADERS = listOf("X-Canvas-Caps", "X-Meeshy-Capabilities", "X-Device-Locale")
    }
}
