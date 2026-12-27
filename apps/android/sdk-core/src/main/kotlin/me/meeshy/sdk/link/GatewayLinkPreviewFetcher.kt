package me.meeshy.sdk.link

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.delay
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.LinkPreviewApi
import me.meeshy.sdk.net.api.ServedLinkPreview
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The preview of a site, read by the GATEWAY (#26656): text and image come back in one answer, on the connection already
 * open to it, and the site never sees the reader's address. What was read stays in MEMORY for the account, across the
 * conversations it opens — never on disk (#19120), never past its sign-out.
 *
 * The page is read by the device itself ([direct]) in two cases only: a gateway without the route (404), and a guest, whom
 * the route refuses. `data: null` is an answer (nothing readable, or previews turned off) and never sends the device to the
 * site. A throttled request waits for its turn instead of being remembered as a failure.
 *
 * Callers never ask for a link of an end-to-end encrypted message.
 */
@Singleton
public class GatewayLinkPreviewFetcher internal constructor(
    private val api: LinkPreviewApi,
    private val direct: LinkPreviewFetcher,
    private val account: () -> String?,
    private val clock: () -> Long,
) : LinkPreviewFetcher, PerAccountCache {

    @Inject
    public constructor(api: LinkPreviewApi, session: SessionRepository) :
        this(api, OkHttpLinkPreviewFetcher(), { session.currentUserId }, System::currentTimeMillis)

    private class Held(val account: String?, val previews: LinkPreviewCache)

    private val lock = Any()
    private var held = Held(null, LinkPreviewCache())

    override suspend fun fetch(url: String): LinkPreviewOutcome {
        val key = LinkPreviewParser.canonicalize(url)
        val reader = account()
        return known(reader, key) ?: ask(reader, key)
    }

    override suspend fun clear(): Unit = synchronized(lock) { held = Held(null, LinkPreviewCache()) }

    private fun known(reader: String?, url: String): LinkPreviewOutcome? = synchronized(lock) {
        if (held.account != reader) held = Held(reader, LinkPreviewCache())
        when (val lookup = held.previews.evictStale(clock()).lookup(url, clock())) {
            is LinkPreviewLookup.Cached -> LinkPreviewOutcome.Resolved(lookup.metadata)
            LinkPreviewLookup.RecentlyFailed -> LinkPreviewOutcome.Empty
            LinkPreviewLookup.InFlight, LinkPreviewLookup.ShouldFetch -> null
        }
    }

    private suspend fun ask(reader: String?, url: String): LinkPreviewOutcome {
        repeat(MAX_ASKS) {
            when (val answer = apiCall { api.preview(url) }) {
                is NetworkResult.Success -> return keep(reader, url, answer.data.outcomeOf(url))
                is NetworkResult.Failure -> when {
                    answer.error.saysNothingToShow() -> return keep(reader, url, LinkPreviewOutcome.Empty)
                    answer.error.leavesTheSiteToTheDevice() -> return direct.fetch(url).let { if (it == LinkPreviewOutcome.Empty) it else keep(reader, url, it) }
                    answer.error.httpStatus != THROTTLED -> return LinkPreviewOutcome.Empty
                    else -> delay((answer.error.retryAfterSeconds ?: WINDOW_SECONDS).coerceIn(1, WINDOW_SECONDS) * 1000L)
                }
            }
        }
        return LinkPreviewOutcome.Empty
    }

    private fun keep(reader: String?, url: String, outcome: LinkPreviewOutcome): LinkPreviewOutcome {
        synchronized(lock) {
            if (held.account == reader) held = Held(reader, held.previews.resolve(url, outcome, clock()).lightened())
        }
        return outcome
    }

    /** The oldest previews leave first once their images weigh more than [MAX_IMAGE_CHARS]. */
    private fun LinkPreviewCache.lightened(): LinkPreviewCache {
        var room = MAX_IMAGE_CHARS
        val kept = entries.entries.sortedByDescending { it.value.fetchedAtMillis }.takeWhile { (_, entry) ->
            room -= entry.metadata.imageJpeg?.length ?: 0
            room >= 0
        }
        return if (kept.size == entries.size) this else copy(entries = kept.associate { it.key to it.value })
    }

    private fun ServedLinkPreview.outcomeOf(url: String): LinkPreviewOutcome {
        val metadata = LinkMetadata(
            id = url,
            title = title,
            description = description,
            siteName = siteName ?: LinkPreviewParser.hostOf(url),
            imageJpeg = image?.data?.takeIf { it.isNotBlank() },
        )
        return if (metadata.hasAnyVisibleField) LinkPreviewOutcome.Resolved(metadata) else LinkPreviewOutcome.Empty
    }

    /** `success: true, data: null` carries neither a status nor a code. */
    private fun ApiError.saysNothingToShow(): Boolean = httpStatus == null && code == null

    private fun ApiError.leavesTheSiteToTheDevice(): Boolean = httpStatus == ROUTE_ABSENT || code == GUEST_REFUSED

    private companion object {
        const val ROUTE_ABSENT = 404
        const val THROTTLED = 429
        const val GUEST_REFUSED = "REGISTERED_USER_REQUIRED"
        const val WINDOW_SECONDS = 60
        const val MAX_ASKS = 4
        const val MAX_IMAGE_CHARS = 4 * 1024 * 1024
    }
}

@Module
@InstallIn(SingletonComponent::class)
public interface LinkPreviewModule {
    @Binds
    public fun linkPreviews(gateway: GatewayLinkPreviewFetcher): LinkPreviewFetcher

    @Binds
    @IntoSet
    public fun linkPreviewAccountCache(gateway: GatewayLinkPreviewFetcher): PerAccountCache
}
