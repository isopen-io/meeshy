package me.meeshy.sdk.blooddistance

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
import me.meeshy.sdk.model.blooddistance.BloodDistanceEvent
import me.meeshy.sdk.model.blooddistance.BloodDistanceRoster
import me.meeshy.sdk.model.blooddistance.BloodDistanceRosterSnapshot
import me.meeshy.sdk.model.blooddistance.BloodDistanceSnapshotWire
import me.meeshy.sdk.model.blooddistance.BloodDistanceState
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.net.api.BloodDistanceApi
import me.meeshy.sdk.relation.RelativeStatesReader
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.BloodDistanceSocketEventsManager

/** Ce que l'interface lit des distances aux Sangs dont la position m'est ouverte. */
interface BloodDistanceStore {
    /** Toutes les distances servies, par personne — un état expiré y reste jusqu'au prochain rattrapage, mais ne se lit plus. */
    val roster: StateFlow<BloodDistanceRoster>

    /** L'identité du compte connecté : mon propre état n'est jamais rangé comme celui d'un autre. */
    val viewerId: String?

    /** L'état BRUT d'une personne ; l'affichage le confronte à son expiration ([BloodDistanceState.isLiveAt]). */
    fun stateOf(userId: String?): Flow<BloodDistanceState?>
}

/** Où la dernière liste servie se range entre deux lancements ; une lecture ou une écriture qui échoue ne casse rien. */
interface BloodDistanceRosterCache {
    fun read(): BloodDistanceRosterSnapshot?

    /** `null` efface. */
    fun write(snapshot: BloodDistanceRosterSnapshot?)
}

/** Un fichier JSON privé de l'application : un seul compte à la fois, vidé au changement de compte. */
class FileBloodDistanceRosterCache(context: Context, private val json: Json) : BloodDistanceRosterCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): BloodDistanceRosterSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(BloodDistanceRosterSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: BloodDistanceRosterSnapshot?) {
        runCatching {
            if (snapshot == null || snapshot.items.isEmpty()) {
                file.delete()
            } else {
                file.writeText(json.encodeToString(BloodDistanceRosterSnapshot.serializer(), snapshot))
            }
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_blood_distance_roster.json"
    }
}

/** Les flux qui nourrissent le magasin — isolés pour que les tests les pilotent à la main. */
internal class BloodDistanceSources(
    val events: Flow<BloodDistanceEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<BloodDistanceState>?,
    val viewerId: () -> String?,
    val cache: BloodDistanceRosterCache,
    val now: () -> Long,
)

/**
 * LA DISTANCE D'UN SANG, CÔTÉ LECTEUR (#18752) — le branchement de [BloodDistanceRoster], patron de `MotionRepository`
 * (#18742).
 *
 * `blood-distance:updated` (qui REMPLACE) / `blood-distance:cleared` s'appliquent dans l'ordre du fil ; à chaque socket
 * accrochée, le rattrapage (`GET /relations/distances`) fait foi, sauf pour qui un événement a touché depuis. CACHE-FIRST :
 * la dernière liste servie est rangée par compte et se peint dès la construction, sans les états expirés. Aucune annonce,
 * aucune notification : une distance n'est pas un événement. La déconnexion ou le changement de compte vident tout ([clear]).
 */
@Singleton
class BloodDistanceRepository internal constructor(
    private val sources: BloodDistanceSources,
    dispatcher: CoroutineDispatcher,
) : BloodDistanceStore, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: BloodDistanceApi,
        sockets: BloodDistanceSocketEventsManager,
        states: RelativeStatesReader,
        sessionRepository: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        BloodDistanceSources(
            events = sockets.events,
            connected = states.catchUps(RelativeStateKind.DISTANCES),
            snapshot = { states.read(RelativeStateKind.DISTANCES, BloodDistanceSnapshotWire.serializer()) { api.snapshot() }?.served(json) },
            viewerId = { sessionRepository.currentUserId },
            cache = FileBloodDistanceRosterCache(context, json),
            now = System::currentTimeMillis,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(restored())
    override val roster: StateFlow<BloodDistanceRoster> = _roster.asStateFlow()

    override val viewerId: String? get() = sources.viewerId()

    init {
        scope.launch { sources.events.collect(::receive) }
        scope.launch { sources.connected.distinctUntilChanged().filter { it }.collect { launch { catchUp() } } }
        scope.launch { roster.map { it.byUser }.distinctUntilChanged().collect(::persist) }
    }

    override fun stateOf(userId: String?): Flow<BloodDistanceState?> =
        roster.map { roster -> userId?.let(roster.byUser::get) }.distinctUntilChanged()

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filterNot { item -> item.userId == viewer }, mark) }
    }

    override suspend fun clear() {
        reduce { BloodDistanceRoster() }
        sources.cache.write(null)
    }

    private fun restored(): BloodDistanceRoster =
        sources.cache.read()?.restore(sources.viewerId(), sources.now()) ?: BloodDistanceRoster()

    private fun persist(byUser: Map<String, BloodDistanceState>) {
        val viewer = sources.viewerId() ?: return
        sources.cache.write(BloodDistanceRosterSnapshot.of(viewer, BloodDistanceRoster(byUser = byUser)))
    }

    /** Mon propre état n'entre jamais dans le registre. */
    private fun receive(event: BloodDistanceEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event) }
    }

    private fun reduce(transition: (BloodDistanceRoster) -> BloodDistanceRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface BloodDistanceStoreModule {
    @Binds
    fun bindStore(repository: BloodDistanceRepository): BloodDistanceStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: BloodDistanceRepository): PerAccountCache
}
