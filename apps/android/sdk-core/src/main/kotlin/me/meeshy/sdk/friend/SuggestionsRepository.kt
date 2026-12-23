package me.meeshy.sdk.friend

import androidx.room.withTransaction
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.SuggestionDao
import me.meeshy.core.database.dao.SyncMetaDao
import me.meeshy.core.database.entity.SuggestionEntity
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.SwrCacheSource
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.cache.cacheFirstFlow
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.model.friend.FriendSuggestion
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.commitOrWrite
import java.time.LocalDate
import javax.inject.Inject
import javax.inject.Singleton

/** Thrown when a suggestions revalidation fails; carries the API error message. */
internal class SuggestionsSyncException(message: String) : Exception(message)

/**
 * Room-backed [SwrCacheSource] for the friend suggestions of the day (#21314) — the selection
 * `GET /directory/suggestions` serves, stable for the whole UTC day.
 *
 * It replaces the empty-query user search, which the gateway refuses (#12488): no search is ever
 * issued from here. The last successful fetch is persisted so a suggestions surface paints
 * instantly on a cold launch, before any network call, then revalidates in the background.
 *
 * Each suggestion is stored as a serialized payload plus a `sortIndex` that preserves the
 * gateway's order (never re-derived in SQL); `sync_meta` records freshness so a synced-but-empty
 * list (a real "no one to suggest") is distinguished from a cold cache (`null`). A row that no
 * longer decodes (a payload written by an older build) is dropped, never fatal.
 *
 * A revalidation failure leaves the last good data in place (it throws so [cacheFirstFlow]'s
 * `onRevalidateError` surfaces the message); a cold failure keeps the cache `null` so the UI can
 * retry.
 */
internal class RoomSuggestionsSource(
    private val database: MeeshyDatabase,
    private val suggestionDao: SuggestionDao,
    private val syncMetaDao: SyncMetaDao,
    private val friendRepository: FriendRepository,
    private val clock: CacheClock,
    private val fence: AccountFence? = null,
) : SwrCacheSource<List<FriendSuggestion>> {

    override fun observe(): Flow<List<FriendSuggestion>?> =
        combine(
            suggestionDao.observeAll(),
            syncMetaDao.observe(RESOURCE_KEY),
        ) { rows, syncedAt ->
            if (rows.isEmpty() && syncedAt == null) {
                null
            } else {
                rows.mapNotNull { row ->
                    runCatching { MeeshyApi.json.decodeFromString<FriendSuggestion>(row.payload) }.getOrNull()
                }
            }
        }

    override fun lastSyncedAt(): Flow<Long?> = syncMetaDao.observe(RESOURCE_KEY)

    override suspend fun revalidate() {
        val ticket = fence?.currentTicket()
        when (val result = friendRepository.suggestions()) {
            is NetworkResult.Success -> persist(result.data.suggestions, ticket)
            is NetworkResult.Failure -> throw SuggestionsSyncException(result.error.message)
        }
    }

    /**
     * Écarte [userId] : la ligne quitte le cache TOUT DE SUITE, la passerelle confirme ensuite ;
     * un refus la remet à sa place (son `sortIndex` est gardé).
     */
    suspend fun dismiss(userId: String): NetworkResult<Unit> {
        if (userId.isBlank()) return NetworkResult.Success(Unit)
        val ticket = fence?.currentTicket()
        val snapshot = suggestionDao.find(userId)
        fence.commitOrWrite(ticket) { suggestionDao.delete(userId) }
        val result = friendRepository.dismissSuggestion(userId)
        if (result is NetworkResult.Failure && snapshot != null) {
            fence.commitOrWrite(ticket) { suggestionDao.upsertAll(listOf(snapshot)) }
        }
        return result
    }

    private suspend fun persist(suggestions: List<FriendSuggestion>, ticket: AccountTicket?) {
        val now = clock.nowMillis()
        val rows = suggestions.mapIndexed { index, suggestion ->
            SuggestionEntity(
                userId = suggestion.id,
                payload = MeeshyApi.json.encodeToString(suggestion),
                sortIndex = index,
                cachedAt = now,
            )
        }
        fence.commitOrWrite(ticket) {
            database.withTransaction {
                if (rows.isEmpty()) {
                    suggestionDao.clear()
                } else {
                    suggestionDao.upsertAll(rows)
                    suggestionDao.deleteNotIn(rows.map { it.userId })
                }
                syncMetaDao.upsert(SyncMetaEntity(RESOURCE_KEY, now))
            }
        }
    }

    internal companion object {
        const val RESOURCE_KEY: String = "discover_suggestions"
    }
}

/**
 * The friend-suggestions surface (#21314). [suggestionsStream] serves the last persisted selection
 * immediately (no cold spinner, cold or offline, surviving process death) and revalidates against
 * the network in the background; [dismiss] removes a person optimistically.
 */
@Singleton
class SuggestionsRepository @Inject constructor(
    database: MeeshyDatabase,
    suggestionDao: SuggestionDao,
    private val syncMetaDao: SyncMetaDao,
    friendRepository: FriendRepository,
    private val fence: AccountFence? = null,
) {
    private val source = RoomSuggestionsSource(
        database = database,
        suggestionDao = suggestionDao,
        syncMetaDao = syncMetaDao,
        friendRepository = friendRepository,
        clock = SystemCacheClock,
        fence = fence,
    )

    fun suggestionsStream(
        onSyncError: (Throwable) -> Unit = {},
    ): Flow<CacheResult<List<FriendSuggestion>>> =
        cacheFirstFlow(CachePolicy.Suggestions, source, onRevalidateError = onSyncError)

    /** Pull-to-refresh : revalide maintenant, sans attendre la péremption ; le flux observe l'écriture Room. */
    suspend fun refresh() {
        source.revalidate()
    }

    /** Écarte une personne proposée, optimiste, avec retour arrière si la passerelle refuse. */
    suspend fun dismiss(userId: String): NetworkResult<Unit> = source.dismiss(userId)

    /**
     * Combien de personnes ont été proposées depuis la dernière ouverture de la vue Amis (#26118), pour la pastille du
     * bouton Amis. Le jour vu vit avec le cache du compte (`sync_meta`, en jours depuis l'époque) : aucun appel réseau
     * ne le porte, et il s'efface avec les données du compte.
     */
    fun newSuggestionCount(): Flow<Int> =
        combine(suggestionsStream(), syncMetaDao.observe(SEEN_DAY_KEY)) { served, seen ->
            FriendsAttention.newSuggestionCount(served.valueOrNull.orEmpty(), seen?.let { LocalDate.ofEpochDay(it).toString() })
        }.distinctUntilChanged()

    /** La vue Amis vient de montrer [shown] : ses personnes ne sont plus nouvelles. Un jour ne recule jamais. */
    suspend fun markSeen(shown: List<FriendSuggestion>) {
        val ticket = fence?.currentTicket()
        val newest = FriendsAttention.newestSuggestionDay(shown) ?: return
        val day = runCatching { LocalDate.parse(newest).toEpochDay() }.getOrNull() ?: return
        val seen = syncMetaDao.lastSyncedAt(SEEN_DAY_KEY)
        if (seen != null && seen >= day) return
        fence.commitOrWrite(ticket) { syncMetaDao.upsert(SyncMetaEntity(SEEN_DAY_KEY, day)) }
    }

    internal companion object {
        const val SEEN_DAY_KEY: String = "discover_suggestions_seen_day"
    }
}
