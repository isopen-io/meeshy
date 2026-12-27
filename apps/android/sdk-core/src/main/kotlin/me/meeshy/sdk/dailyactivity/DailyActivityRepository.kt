package me.meeshy.sdk.dailyactivity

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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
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
import me.meeshy.sdk.model.dailyactivity.DailyActivityEvent
import me.meeshy.sdk.model.dailyactivity.DailyActivityRoster
import me.meeshy.sdk.model.dailyactivity.DailyActivityRosterSnapshot
import me.meeshy.sdk.model.dailyactivity.DailyActivitySnapshotWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityState
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.net.api.DailyActivityApi
import me.meeshy.sdk.relation.RelativeStatesReader
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.DailyActivitySocketEventsManager

/** Ce que l'interface lit des pas du jour des personnes qui me les servent. */
interface DailyActivityStore {
    val roster: StateFlow<DailyActivityRoster>

    val viewerId: String?

    /** L'état d'une personne : `null` sans état, une fois son jour fini, ou pour moi-même. */
    fun stateOf(userId: String?): Flow<DailyActivityState?>
}

interface DailyActivityRosterCache {
    fun read(): DailyActivityRosterSnapshot?

    /** `null` efface. */
    fun write(snapshot: DailyActivityRosterSnapshot?)
}

/**
 * Un fichier JSON privé, dans `noBackupFilesDir` (jamais sauvegardé ni transféré) : un seul compte à la fois, le jour et
 * les valeurs arrondies, rien d'autre.
 */
class FileDailyActivityRosterCache(context: Context, private val json: Json) : DailyActivityRosterCache {
    private val file = File(context.applicationContext.noBackupFilesDir, FILE_NAME)

    override fun read(): DailyActivityRosterSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(DailyActivityRosterSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: DailyActivityRosterSnapshot?) {
        runCatching {
            if (snapshot == null || snapshot.items.isEmpty()) {
                file.delete()
            } else {
                file.writeText(json.encodeToString(DailyActivityRosterSnapshot.serializer(), snapshot))
            }
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_daily_activity_roster.json"
    }
}

internal class DailyActivitySources(
    val events: Flow<DailyActivityEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<DailyActivityState>?,
    val viewerId: () -> String?,
    val cache: DailyActivityRosterCache,
    val now: () -> Long,
    /** L'horloge qui fait tomber un état fini à l'écran : une minute suffit. */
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
 * MES PAS DU JOUR, CÔTÉ SANG (#18750) — le branchement de [DailyActivityRoster], patron de `UnwellRepository`.
 *
 * `activity:updated` / `activity:cleared` s'appliquent dans l'ordre du fil ; à chaque socket accrochée, le rattrapage
 * (`GET /relations/activity`) fait foi, sauf pour qui un événement a touché depuis. CACHE-FIRST : le dernier roster servi
 * est rangé par compte, jamais fini. Mon propre état n'y entre jamais. La déconnexion ou le changement de compte vident
 * tout. Aucune annonce, aucun push.
 */
@Singleton
class DailyActivityRepository internal constructor(
    private val sources: DailyActivitySources,
    dispatcher: CoroutineDispatcher,
) : DailyActivityStore, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: DailyActivityApi,
        sockets: DailyActivitySocketEventsManager,
        states: RelativeStatesReader,
        sessionRepository: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        DailyActivitySources(
            events = sockets.events,
            connected = states.catchUps(RelativeStateKind.ACTIVITY),
            snapshot = { states.read(RelativeStateKind.ACTIVITY, DailyActivitySnapshotWire.serializer()) { api.snapshot() }?.served(json) },
            viewerId = { sessionRepository.currentUserId },
            cache = FileDailyActivityRosterCache(context, json),
            now = System::currentTimeMillis,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(restored())
    override val roster: StateFlow<DailyActivityRoster> = _roster.asStateFlow()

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

    override fun stateOf(userId: String?): Flow<DailyActivityState?> =
        combine(roster, sources.ticks.onStart { emit(Unit) }) { current, _ ->
            userId?.takeIf { it != sources.viewerId() }?.let { current.stateOf(it, sources.now()) }
        }.distinctUntilChanged()

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filter { item -> item.userId != viewer }, mark) }
    }

    override suspend fun clear() {
        reduce { DailyActivityRoster() }
        sources.cache.write(null)
    }

    private fun restored(): DailyActivityRoster =
        sources.cache.read()?.restore(sources.viewerId(), sources.now()) ?: DailyActivityRoster()

    private fun persist(byUser: Map<String, DailyActivityState>) {
        val viewer = sources.viewerId() ?: return
        sources.cache.write(DailyActivityRosterSnapshot.of(viewer, DailyActivityRoster(byUser = byUser), sources.now()))
    }

    private fun receive(event: DailyActivityEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event) }
    }

    private fun reduce(transition: (DailyActivityRoster) -> DailyActivityRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface DailyActivityStoreModule {
    @Binds
    fun bindStore(repository: DailyActivityRepository): DailyActivityStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: DailyActivityRepository): PerAccountCache
}
