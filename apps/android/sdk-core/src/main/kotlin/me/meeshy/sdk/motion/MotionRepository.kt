package me.meeshy.sdk.motion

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
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.motion.MotionEvent
import me.meeshy.sdk.model.motion.MotionRoster
import me.meeshy.sdk.model.motion.MotionRosterSnapshot
import me.meeshy.sdk.model.motion.MotionState
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MotionApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MotionSocketEventsManager
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketManager

/** Ce que l'interface lit des modes de déplacement des Sangs qui me les partagent. */
interface MotionStore {
    /** Tous les états servis, par personne — un état expiré y reste jusqu'au prochain rattrapage, mais ne se lit plus. */
    val roster: StateFlow<MotionRoster>

    /** L'identité du compte connecté : mon propre état n'est jamais rangé comme celui d'un autre. */
    val viewerId: String?

    /** L'état BRUT d'une personne ; l'affichage le confronte à son expiration ([MotionState.isLiveAt]). */
    fun stateOf(userId: String?): Flow<MotionState?>
}

/** Où le dernier roster servi se range entre deux lancements ; une lecture ou une écriture qui échoue ne casse rien. */
interface MotionRosterCache {
    fun read(): MotionRosterSnapshot?

    /** `null` efface. */
    fun write(snapshot: MotionRosterSnapshot?)
}

/** Un fichier JSON privé de l'application : un seul compte à la fois, vidé au changement de compte. */
class FileMotionRosterCache(context: Context, private val json: Json) : MotionRosterCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): MotionRosterSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(MotionRosterSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: MotionRosterSnapshot?) {
        runCatching {
            if (snapshot == null || snapshot.items.isEmpty()) {
                file.delete()
            } else {
                file.writeText(json.encodeToString(MotionRosterSnapshot.serializer(), snapshot))
            }
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_motion_roster.json"
    }
}

/** Les flux qui nourrissent le magasin — isolés pour que les tests les pilotent à la main. */
internal class MotionSources(
    val events: Flow<MotionEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<MotionState>?,
    val viewerId: () -> String?,
    val cache: MotionRosterCache,
    val now: () -> Long,
)

/**
 * LE MODE DE DÉPLACEMENT, CÔTÉ LECTEUR (#18742) — le branchement de [MotionRoster], patron de `SleepRepository` (#18740).
 *
 * `motion:updated` (qui REMPLACE) / `motion:cleared` s'appliquent dans l'ordre du fil ; à chaque socket accrochée, le
 * rattrapage (`GET /relations/motion`) fait foi, sauf pour qui un événement a touché depuis. CACHE-FIRST : le dernier
 * roster servi est rangé par compte et se peint dès la construction, sans les états expirés. Aucune annonce, aucune
 * notification : changer de mode n'est pas un événement. La déconnexion ou le changement de compte vident tout ([clear]).
 */
@Singleton
class MotionRepository internal constructor(
    private val sources: MotionSources,
    dispatcher: CoroutineDispatcher,
) : MotionStore, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: MotionApi,
        sockets: MotionSocketEventsManager,
        socketManager: SocketManager,
        sessionRepository: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        MotionSources(
            events = sockets.events,
            connected = socketManager.connectionState.map { it == SocketConnectionState.CONNECTED },
            snapshot = { (apiCall { api.snapshot() } as? NetworkResult.Success)?.data?.served(json) },
            viewerId = { sessionRepository.currentUserId },
            cache = FileMotionRosterCache(context, json),
            now = System::currentTimeMillis,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(restored())
    override val roster: StateFlow<MotionRoster> = _roster.asStateFlow()

    override val viewerId: String? get() = sources.viewerId()

    init {
        scope.launch { sources.events.collect(::receive) }
        scope.launch { sources.connected.distinctUntilChanged().filter { it }.collect { launch { catchUp() } } }
        scope.launch { roster.map { it.byUser }.distinctUntilChanged().collect(::persist) }
    }

    override fun stateOf(userId: String?): Flow<MotionState?> =
        roster.map { roster -> userId?.let(roster.byUser::get) }.distinctUntilChanged()

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filterNot { item -> item.userId == viewer }, mark) }
    }

    override suspend fun clear() {
        reduce { MotionRoster() }
        sources.cache.write(null)
    }

    private fun restored(): MotionRoster = sources.cache.read()?.restore(sources.viewerId(), sources.now()) ?: MotionRoster()

    private fun persist(byUser: Map<String, MotionState>) {
        val viewer = sources.viewerId() ?: return
        sources.cache.write(MotionRosterSnapshot.of(viewer, MotionRoster(byUser = byUser)))
    }

    /** Mon propre état n'entre jamais dans le registre. */
    private fun receive(event: MotionEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event) }
    }

    private fun reduce(transition: (MotionRoster) -> MotionRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MotionStoreModule {
    @Binds
    fun bindStore(repository: MotionRepository): MotionStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: MotionRepository): PerAccountCache
}
