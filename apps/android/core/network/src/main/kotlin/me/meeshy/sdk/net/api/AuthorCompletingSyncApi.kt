package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.net.ClientCapability
import me.meeshy.sdk.model.sync.SyncResponse
import me.meeshy.sdk.model.sync.SyncThreadWindow
import me.meeshy.sdk.net.MeeshyApi
import retrofit2.Response

/**
 * [SyncApi] dont les fenêtres jointes se lisent comme celles de [AuthorCompletingMessageApi] (#23294) : auteurs réduits, puis
 * complétés. Une fenêtre qui ne se complète pas manque : son fil se lit par sa route, entière.
 */
internal class AuthorCompletingSyncApi(
    private val whole: SyncApi,
    private val reduced: SyncApi,
    private val authors: MessageAuthors,
) : SyncApi {

    override suspend fun delta(
        since: String,
        collections: String,
        scope: String?,
        seq: Long?,
        cursor: String?,
        fields: String?,
        conversationRow: String?,
        ifNoneMatch: String?,
        windows: Int?,
    ): Response<ApiResponse<SyncResponse>> {
        val api = if (windows != null && authors.announces()) reduced else whole
        val served = api.delta(since, collections, scope, seq, cursor, fields, conversationRow, ifNoneMatch, windows)
        val body = served.body() ?: return served
        val delta = body.data?.takeIf { it.windows.isNotEmpty() } ?: return served
        return Response.success(body.copy(data = delta.copy(windows = completed(delta.windows))), served.raw())
    }

    /** Toutes les personnes en une demande ; ce qu'elle ne complète pas se juge ensuite fenêtre par fenêtre. */
    private suspend fun completed(windows: Map<String, SyncThreadWindow>): Map<String, SyncThreadWindow> {
        val together = authors.completed(windows.values.flatMap { it.messages })
        if (together != null) {
            var next = 0
            return windows.mapValues { (_, window) ->
                window.copy(messages = together.subList(next, next + window.messages.size).toList<ApiMessage>())
                    .also { next += window.messages.size }
            }
        }
        return buildMap {
            windows.forEach { (id, window) -> authors.completed(window.messages)?.let { put(id, window.copy(messages = it)) } }
        }
    }

    companion object {
        fun over(api: MeeshyApi, authors: MessageAuthors): SyncApi = AuthorCompletingSyncApi(
            whole = api.service(SyncApi::class.java),
            reduced = api.announcing(SyncApi::class.java, ClientCapability.IDENTITY_REF_MESSAGES),
            authors = authors,
        )
    }
}
