package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MessagesApiResponse
import me.meeshy.sdk.model.net.ClientCapability
import me.meeshy.sdk.net.MeeshyApi
import retrofit2.Response

/** Ce que l'application sait des auteurs d'une page de messages : le pendant de [SurfaceAuthors] pour les conversations. */
interface MessageAuthors {
    /** Des personnes sont déjà connues : une page réduite se complète le plus souvent sans rien demander. */
    suspend fun announces(): Boolean

    /** La page complète, ou `null` quand un auteur réduit ne se complète pas : elle se relit alors entière. */
    suspend fun completed(messages: List<ApiMessage>): List<ApiMessage>?
}

/**
 * [MessageApi] dont les pages (fenêtre, historique, rattrapage, médias) se lisent sans répéter à chaque message le pseudo, le
 * nom et l'avatar de son auteur (#23294). Rien ne quitte cette classe sans auteur complet : ni Room, ni un écran ne voit une
 * personne vide. La lecture d'UN message ([listAround]) reste entière : il n'y a rien à épargner, et un push n'attend pas une
 * seconde requête.
 */
internal class AuthorCompletingMessageApi(
    private val whole: MessageApi,
    private val reduced: MessageApi,
    private val authors: MessageAuthors,
) : MessageApi by whole {

    override suspend fun list(conversationId: String, offset: Int?, limit: Int?, before: String?): ApiResponse<List<ApiMessage>> =
        page({ list(conversationId, offset, limit, before) }, { it.data }) { served, rows -> served.copy(data = rows) }

    /** Un 304 confirme la fenêtre gardée, déjà complète : la version d'une personne compte dans le validateur. */
    override suspend fun listConditional(conversationId: String, ifNoneMatch: String?): Response<ApiResponse<List<ApiMessage>>> =
        page({ listConditional(conversationId, ifNoneMatch) }, { it.body()?.data }) { served, rows ->
            Response.success(served.body()?.copy(data = rows), served.raw())
        }

    override suspend fun listAfter(conversationId: String, after: String, limit: Int?): MessagesApiResponse =
        messages { listAfter(conversationId, after, limit) }

    override suspend fun listWindowAround(conversationId: String, messageId: String, limit: Int): MessagesApiResponse =
        messages { listWindowAround(conversationId, messageId, limit) }

    override suspend fun listMedia(
        conversationId: String,
        view: String,
        limit: Int,
        includeReplies: Boolean,
        includeTranslations: Boolean,
        kinds: String?,
        query: String?,
        before: String?,
        languages: String?,
    ): MessagesApiResponse =
        messages { listMedia(conversationId, view, limit, includeReplies, includeTranslations, kinds, query, before, languages) }

    private suspend fun messages(read: suspend MessageApi.() -> MessagesApiResponse): MessagesApiResponse =
        page(read, { it.data }) { served, rows -> served.copy(data = rows) }

    private suspend fun <Page> page(
        read: suspend MessageApi.() -> Page,
        rows: (Page) -> List<ApiMessage>?,
        replacing: (Page, List<ApiMessage>) -> Page,
    ): Page {
        if (!authors.announces()) return whole.read()
        val served = reduced.read()
        val messages = rows(served) ?: return served
        return authors.completed(messages)?.let { replacing(served, it) } ?: whole.read()
    }

    companion object {
        fun over(api: MeeshyApi, authors: MessageAuthors): MessageApi =
            AuthorCompletingMessageApi(api.messages, api.announcing(MessageApi::class.java, ClientCapability.IDENTITY_REF_MESSAGES), authors)
    }
}
