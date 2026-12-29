package me.meeshy.sdk.identity

import java.io.IOException
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MessagesApiResponse
import me.meeshy.sdk.model.hydratingIdentities
import me.meeshy.sdk.model.hydratingIdentity
import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.model.net.ClientCapability
import me.meeshy.sdk.model.people
import me.meeshy.sdk.model.servedIdentity
import me.meeshy.sdk.model.sync.SyncResponse
import me.meeshy.sdk.model.sync.SyncThreadWindow
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.announcing

/**
 * Ce que les messages, le fil et les commentaires font des personnes qu'ils reçoivent (#26651, miroir de
 * `SurfaceIdentityHydrating` iOS) ; la liste des conversations a [ConversationIdentities].
 *
 * Chaque fonction exécute la lecture qu'on lui donne en annonçant la capacité de SA surface, puis rend la page complétée depuis
 * le cache de personnes : nom, pseudo, avatar et contour. Une passerelle qui sert la page entière (ancienne version, budget
 * d'identités bas) est lue telle quelle. Quand une personne réduite ne se complète pas (route d'identités en échec, budget
 * épuisé ou indisponible, personne absente), la MÊME lecture est rejouée sans l'annonce, donc servie entière (#23296) : une
 * page réduite n'atteint jamais ni un écran, ni Room, avec un nom vide.
 */
interface SurfaceIdentities {
    suspend fun messages(read: suspend () -> ApiResponse<List<ApiMessage>>): ApiResponse<List<ApiMessage>>

    suspend fun messagePage(read: suspend () -> MessagesApiResponse): MessagesApiResponse

    suspend fun messageWindow(read: suspend () -> ConditionalResult<List<ApiMessage>>): ConditionalResult<List<ApiMessage>>

    /**
     * Les fenêtres de messages que `/sync` joint à la liste. Une fenêtre qui ne se complète pas MANQUE, seule : son fil se lit
     * par sa route, et la liste n'est jamais redemandée pour elle.
     */
    suspend fun joinedWindows(read: suspend () -> ConditionalResult<SyncResponse>): ConditionalResult<SyncResponse>

    /** Le fil sous toutes ses portées : accueil, profil, communauté, hashtag, près de moi, réels, stories, humeurs, signets. */
    suspend fun posts(read: suspend () -> ApiResponse<List<ApiPost>>): ApiResponse<List<ApiPost>>

    suspend fun comments(read: suspend () -> ApiResponse<List<ApiPostComment>>): ApiResponse<List<ApiPostComment>>

    /** Aucune annonce : chaque page se lit entière, comme avant. */
    object None : SurfaceIdentities {
        override suspend fun messages(read: suspend () -> ApiResponse<List<ApiMessage>>) = read()
        override suspend fun messagePage(read: suspend () -> MessagesApiResponse) = read()
        override suspend fun messageWindow(read: suspend () -> ConditionalResult<List<ApiMessage>>) = read()
        override suspend fun joinedWindows(read: suspend () -> ConditionalResult<SyncResponse>) = read()
        override suspend fun posts(read: suspend () -> ApiResponse<List<ApiPost>>) = read()
        override suspend fun comments(read: suspend () -> ApiResponse<List<ApiPostComment>>) = read()
    }
}

/** Une page servie SANS l'annonce porte encore une personne réduite : elle est refusée comme un échec réseau, jamais dessinée. */
class UnresolvedIdentitiesException : IOException("A page was served with people that could not be identified")

class KnownPeopleSurfaceIdentities(
    private val store: KnownPeopleStore,
    private val resolver: IdentityRefResolver,
    private val announce: suspend () -> Boolean,
) : SurfaceIdentities {

    override suspend fun messages(read: suspend () -> ApiResponse<List<ApiMessage>>): ApiResponse<List<ApiMessage>> =
        identified(ClientCapability.IDENTITY_REF_MESSAGES, read) { page ->
            val rows = page.data ?: return@identified page
            completedMessages(rows)?.let { page.copy(data = it) }
        }

    override suspend fun messagePage(read: suspend () -> MessagesApiResponse): MessagesApiResponse =
        identified(ClientCapability.IDENTITY_REF_MESSAGES, read) { page ->
            completedMessages(page.data)?.let { page.copy(data = it) }
        }

    override suspend fun messageWindow(
        read: suspend () -> ConditionalResult<List<ApiMessage>>,
    ): ConditionalResult<List<ApiMessage>> =
        identified(ClientCapability.IDENTITY_REF_MESSAGES, read) { result ->
            if (result !is ConditionalResult.Fresh) return@identified result
            completedMessages(result.data)?.let { result.copy(data = it) }
        }

    override suspend fun joinedWindows(read: suspend () -> ConditionalResult<SyncResponse>): ConditionalResult<SyncResponse> {
        val result = if (announce()) announcing(ClientCapability.IDENTITY_REF_MESSAGES, read) else read()
        if (result !is ConditionalResult.Fresh || result.data.windows.isEmpty()) return result
        return result.copy(data = result.data.copy(windows = completedWindows(result.data.windows)))
    }

    /** Toutes les personnes en une demande ; ce qu'elle ne complète pas se juge ensuite fenêtre par fenêtre, sans rien demander. */
    private suspend fun completedWindows(windows: Map<String, SyncThreadWindow>): Map<String, SyncThreadWindow> {
        val refs = windows.values.flatMap { window -> window.messages.mapNotNull { it.sender?.identityRef } }
        if (refs.isEmpty()) return windows
        resolver.resolveAll(refs)
        return buildMap {
            windows.forEach { (id, window) ->
                val known = held(window.messages.mapNotNull { it.sender?.identityRef }) ?: return@forEach
                put(id, window.copy(messages = window.messages.map { it.hydratingIdentity(known::get) }))
            }
        }
    }

    override suspend fun posts(read: suspend () -> ApiResponse<List<ApiPost>>): ApiResponse<List<ApiPost>> =
        identified(ClientCapability.IDENTITY_REF_FEED, read) { page ->
            val rows = page.data ?: return@identified page
            completedRows(rows, rows.flatMap { it.people }, ApiPost::hydratingIdentities)?.let { page.copy(data = it) }
        }

    override suspend fun comments(read: suspend () -> ApiResponse<List<ApiPostComment>>): ApiResponse<List<ApiPostComment>> =
        identified(ClientCapability.IDENTITY_REF_COMMENTS, read) { page ->
            val rows = page.data ?: return@identified page
            completedRows(rows, rows.flatMap { it.people }, ApiPostComment::hydratingIdentities)?.let { page.copy(data = it) }
        }

    /** Un auteur de message n'apprend rien au cache ici : le nom servi peut être son surnom dans CETTE conversation. */
    private suspend fun completedMessages(rows: List<ApiMessage>): List<ApiMessage>? =
        known(rows.mapNotNull { it.sender?.identityRef })?.let { known -> rows.map { it.hydratingIdentity(known::get) } }

    /** L'auteur d'une publication ou d'un commentaire porte toujours l'identité de son compte : servi entier, il s'apprend. */
    private suspend fun <Row> completedRows(
        rows: List<Row>,
        people: List<ApiAuthor>,
        hydrated: Row.((String) -> KnownPerson?) -> Row,
    ): List<Row>? {
        store.remember(people.mapNotNull { it.servedIdentity })
        return known(people.mapNotNull { it.identityRef })?.let { known -> rows.map { it.hydrated(known::get) } }
    }

    /** [complete] rend `null` quand une personne réduite manque : la même lecture repart alors sans l'annonce. */
    private suspend fun <Served> identified(
        capability: ClientCapability,
        read: suspend () -> Served,
        complete: suspend (Served) -> Served?,
    ): Served {
        if (announce()) complete(announcing(capability, read))?.let { return it }
        return complete(read()) ?: throw UnresolvedIdentitiesException()
    }

    /**
     * Les personnes réduites, lues une fois après résolution ; `null` dès que l'une manque dans la version SERVIE (la règle du
     * web, `resolvedEntry`). Un nom connu sous une autre version resterait en cache tant que la page ne change pas (son
     * validateur la dirait à jour), alors que la page entière sert le bon : la route d'identités peut avoir échoué, ou avoir
     * répondu sans cette personne, ce qui n'est pas une erreur pour elle.
     */
    private suspend fun known(refs: List<IdentityRef>): Map<String, KnownPerson>? {
        if (refs.isEmpty()) return emptyMap()
        resolver.resolveAll(refs)
        return held(refs)
    }

    private fun held(refs: List<IdentityRef>): Map<String, KnownPerson>? = refs.associate { ref ->
        val person = store.person(ref.id)?.takeIf { it.identityVersion == ref.identityVersion } ?: return null
        ref.id to person
    }
}
