package me.meeshy.app.feed

import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.PagedResult

/** Une page de commentaires ou de réponses comme la passerelle la sert : [nextCursor] nul = la dernière. */
internal fun servedPage(rows: List<ApiPostComment>, nextCursor: String? = null): NetworkResult<PagedResult<List<ApiPostComment>>> =
    NetworkResult.Success(PagedResult(rows, Pagination(limit = 20, hasMore = nextCursor != null, nextCursor = nextCursor)))
