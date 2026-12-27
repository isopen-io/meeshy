package me.meeshy.sdk.callavailability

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
import me.meeshy.sdk.model.callavailability.CallAvailabilityEvent
import me.meeshy.sdk.model.callavailability.CallAvailabilityRoster
import me.meeshy.sdk.model.callavailability.CallAvailabilityRosterSnapshot
import me.meeshy.sdk.model.callavailability.CallAvailabilitySnapshotWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityState
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.net.api.CallAvailabilityApi
import me.meeshy.sdk.relation.RelativeStatesReader
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.CallAvailabilitySocketEventsManager

/** Une annonce à faire défiler : « Awa est dispo pour un appel ». Rien pour une fin. */
data class CallAvailabilityNotice(val userId: String, val atMillis: Long)

/** Ce que l'interface lit des statuts « dispo pour un appel » des personnes qui me les servent. */
interface CallAvailabilityStore {
    val roster: StateFlow<CallAvailabilityRoster>

    /** Les annonces, dans l'ordre du fil ; jamais rejouées à un nouvel abonné. */
    val notices: SharedFlow<CallAvailabilityNotice>

    val viewerId: String?

    /** Le statut d'une personne : `null` sans statut, une fois `until` passé, ou pour moi-même. */
    fun stateOf(userId: String?): Flow<CallAvailabilityState?>

    /** La fin poussée (`call_availability_ended`) : retire le statut comme `call-availability:cleared`. */
    fun clearFromPush(userId: String)
}

interface CallAvailabilityRosterCache {
    fun read(): CallAvailabilityRosterSnapshot?

    /** `null` efface. */
    fun write(snapshot: CallAvailabilityRosterSnapshot?)
}

/** Un fichier JSON privé : un seul compte à la fois, le début et la fin de chaque statut, rien d'autre. */
class FileCallAvailabilityRosterCache(context: Context, private val json: Json) : CallAvailabilityRosterCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): CallAvailabilityRosterSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(CallAvailabilityRosterSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: CallAvailabilityRosterSnapshot?) {
        runCatching {
            if (snapshot == null || snapshot.items.isEmpty()) {
                file.delete()
            } else {
                file.writeText(json.encodeToString(CallAvailabilityRosterSnapshot.serializer(), snapshot))
            }
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_call_availability_roster.json"
    }
}

internal class CallAvailabilitySources(
    val events: Flow<CallAvailabilityEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<CallAvailabilityState>?,
    val viewerId: () -> String?,
    val cache: CallAvailabilityRosterCache,
    val now: () -> Long,
    /** L'horloge qui fait tomber un statut fini à l'écran : une minute suffit. */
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
 * « DISPO POUR UN APPEL », CÔTÉ LECTEUR (#18743) — le branchement de [CallAvailabilityRoster], patron d'`UnwellRepository`.
 *
 * `call-availability:updated` / `call-availability:cleared` s'appliquent dans l'ordre du fil ; à chaque socket accrochée,
 * le rattrapage (`GET /relations/call-availability`) fait foi, sauf pour qui un événement a touché depuis. CACHE-FIRST : le
 * dernier roster servi est rangé par compte, jamais fini. Mon propre statut n'y entre jamais. L'expiration n'émet rien :
 * le magasin s'élague de lui-même à `until`. La déconnexion ou le changement de compte vident tout.
 */
@Singleton
class CallAvailabilityRepository internal constructor(
    private val sources: CallAvailabilitySources,
    dispatcher: CoroutineDispatcher,
) : CallAvailabilityStore, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: CallAvailabilityApi,
        sockets: CallAvailabilitySocketEventsManager,
        states: RelativeStatesReader,
        sessionRepository: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        CallAvailabilitySources(
            events = sockets.events,
            connected = states.catchUps(RelativeStateKind.CALL_AVAILABILITY),
            snapshot = { states.read(RelativeStateKind.CALL_AVAILABILITY, CallAvailabilitySnapshotWire.serializer()) { api.snapshot() }?.served(json) },
            viewerId = { sessionRepository.currentUserId },
            cache = FileCallAvailabilityRosterCache(context, json),
            now = System::currentTimeMillis,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(restored())
    override val roster: StateFlow<CallAvailabilityRoster> = _roster.asStateFlow()
    private val _notices = MutableSharedFlow<CallAvailabilityNotice>(extraBufferCapacity = NOTICE_BUFFER)
    override val notices: SharedFlow<CallAvailabilityNotice> = _notices.asSharedFlow()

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

    override fun stateOf(userId: String?): Flow<CallAvailabilityState?> =
        combine(roster, sources.ticks.onStart { emit(Unit) }) { current, _ ->
            userId?.takeIf { it != sources.viewerId() }?.let { current.stateOf(it, sources.now()) }
        }.distinctUntilChanged()

    override fun clearFromPush(userId: String) {
        reduce { it.apply(CallAvailabilityEvent.Cleared(userId, reason = null)) }
    }

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filter { item -> item.userId != viewer }, mark) }
    }

    override suspend fun clear() {
        reduce { CallAvailabilityRoster() }
        sources.cache.write(null)
    }

    private fun restored(): CallAvailabilityRoster = sources.cache.read()?.restore(sources.viewerId(), sources.now()) ?: CallAvailabilityRoster()

    private fun persist(byUser: Map<String, CallAvailabilityState>) {
        val viewer = sources.viewerId() ?: return
        sources.cache.write(CallAvailabilityRosterSnapshot.of(viewer, CallAvailabilityRoster(byUser = byUser), sources.now()))
    }

    private fun receive(event: CallAvailabilityEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event) }
        val announced = (event as? CallAvailabilityEvent.Updated)?.announcedAtMillis ?: return
        _notices.tryEmit(CallAvailabilityNotice(event.userId, announced))
    }

    private fun reduce(transition: (CallAvailabilityRoster) -> CallAvailabilityRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }

    private companion object {
        const val NOTICE_BUFFER = 16
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface CallAvailabilityStoreModule {
    @Binds
    fun bindStore(repository: CallAvailabilityRepository): CallAvailabilityStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: CallAvailabilityRepository): PerAccountCache
}
