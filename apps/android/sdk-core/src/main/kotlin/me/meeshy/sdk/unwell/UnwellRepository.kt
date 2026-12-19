package me.meeshy.sdk.unwell

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.unwell.UnwellEvent
import me.meeshy.sdk.model.unwell.UnwellRoster
import me.meeshy.sdk.model.unwell.UnwellRosterSnapshot
import me.meeshy.sdk.model.unwell.UnwellState
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.UnwellApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketManager
import me.meeshy.sdk.socket.UnwellSocketEventsManager

/** Une annonce à faire défiler : « Awa ne se sent pas bien ». Rien pour une levée. */
data class UnwellNotice(val userId: String, val atMillis: Long)

/** Ce que l'interface lit des malaises des personnes qui me les servent. */
interface UnwellStore {
    val roster: StateFlow<UnwellRoster>

    /** Les annonces, dans l'ordre du fil ; jamais rejouées à un nouvel abonné. */
    val notices: SharedFlow<UnwellNotice>

    val viewerId: String?

    /** L'état d'une personne : `null` sans état, une fois `expiresAt` passé, ou pour moi-même. */
    fun stateOf(userId: String?): Flow<UnwellState?>

    /** La levée poussée (`circle_signal_cleared`) : retire l'état comme `unwell:cleared`. */
    fun clearFromPush(userId: String)
}

interface UnwellRosterCache {
    fun read(): UnwellRosterSnapshot?

    /** `null` efface. */
    fun write(snapshot: UnwellRosterSnapshot?)
}

/** Un fichier JSON privé : un seul compte à la fois, le début et la fin de chaque état, rien d'autre. */
class FileUnwellRosterCache(context: Context, private val json: Json) : UnwellRosterCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): UnwellRosterSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(UnwellRosterSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: UnwellRosterSnapshot?) {
        runCatching {
            if (snapshot == null || snapshot.items.isEmpty()) {
                file.delete()
            } else {
                file.writeText(json.encodeToString(UnwellRosterSnapshot.serializer(), snapshot))
            }
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_unwell_roster.json"
    }
}

internal class UnwellSources(
    val events: Flow<UnwellEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<UnwellState>?,
    val viewerId: () -> String?,
    val cache: UnwellRosterCache,
    val now: () -> Long,
    /** L'horloge qui fait tomber un état expiré à l'écran : une minute suffit. */
    val ticks: Flow<Unit> = minuteTicks(),
)

private const val MINUTE_MS = 60_000L

private fun minuteTicks(): Flow<Unit> = flow {
    while (true) {
        delay(MINUTE_MS)
        emit(Unit)
    }
}

/**
 * « JE NE ME SENS PAS BIEN », CÔTÉ SANG (#18749) — le branchement de [UnwellRoster], patron de `FallRepository`.
 *
 * `unwell:declared` / `unwell:cleared` s'appliquent dans l'ordre du fil ; à chaque socket accrochée, le rattrapage
 * (`GET /relations/unwell`) fait foi, sauf pour qui un événement a touché depuis. CACHE-FIRST : le dernier roster servi
 * est rangé par compte, jamais expiré. Mon propre état n'y entre jamais. La déconnexion ou le changement de compte vident
 * tout.
 */
@Singleton
class UnwellRepository internal constructor(
    private val sources: UnwellSources,
    dispatcher: CoroutineDispatcher,
) : UnwellStore, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: UnwellApi,
        sockets: UnwellSocketEventsManager,
        socketManager: SocketManager,
        sessionRepository: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        UnwellSources(
            events = sockets.events,
            connected = socketManager.connectionState.map { it == SocketConnectionState.CONNECTED },
            snapshot = { (apiCall { api.snapshot() } as? NetworkResult.Success)?.data?.served(json) },
            viewerId = { sessionRepository.currentUserId },
            cache = FileUnwellRosterCache(context, json),
            now = System::currentTimeMillis,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(restored())
    override val roster: StateFlow<UnwellRoster> = _roster.asStateFlow()
    private val _notices = MutableSharedFlow<UnwellNotice>(extraBufferCapacity = NOTICE_BUFFER)
    override val notices: SharedFlow<UnwellNotice> = _notices.asSharedFlow()

    override val viewerId: String? get() = sources.viewerId()

    init {
        scope.launch { sources.events.collect(::receive) }
        scope.launch { sources.connected.distinctUntilChanged().filter { it }.collect { launch { catchUp() } } }
        scope.launch { roster.map { it.byUser }.distinctUntilChanged().collect(::persist) }
        scope.launch { roster.map { it.nextExpiryMillis() }.distinctUntilChanged().collectLatest(::pruneAt) }
    }

    private suspend fun pruneAt(expiryMillis: Long?) {
        expiryMillis ?: return
        delay((expiryMillis - sources.now()).coerceAtLeast(0L))
        reduce { it.pruned(sources.now()) }
    }

    override fun stateOf(userId: String?): Flow<UnwellState?> =
        combine(roster, sources.ticks.onStart { emit(Unit) }) { current, _ ->
            userId?.takeIf { it != sources.viewerId() }?.let { current.stateOf(it, sources.now()) }
        }.distinctUntilChanged()

    override fun clearFromPush(userId: String) {
        reduce { it.apply(UnwellEvent.Cleared(userId, reason = null)) }
    }

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filter { item -> item.userId != viewer }, mark) }
    }

    override suspend fun clear() {
        reduce { UnwellRoster() }
        sources.cache.write(null)
    }

    private fun restored(): UnwellRoster = sources.cache.read()?.restore(sources.viewerId(), sources.now()) ?: UnwellRoster()

    private fun persist(byUser: Map<String, UnwellState>) {
        val viewer = sources.viewerId() ?: return
        sources.cache.write(UnwellRosterSnapshot.of(viewer, UnwellRoster(byUser = byUser), sources.now()))
    }

    private fun receive(event: UnwellEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event) }
        val announced = (event as? UnwellEvent.Declared)?.announcedAtMillis ?: return
        _notices.tryEmit(UnwellNotice(event.userId, announced))
    }

    private fun reduce(transition: (UnwellRoster) -> UnwellRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }

    private companion object {
        const val NOTICE_BUFFER = 16
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface UnwellStoreModule {
    @Binds
    fun bindStore(repository: UnwellRepository): UnwellStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: UnwellRepository): PerAccountCache
}
