package me.meeshy.sdk.sleep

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
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.sleep.SleepAnnouncement
import me.meeshy.sdk.model.sleep.SleepEvent
import me.meeshy.sdk.model.sleep.SleepRoster
import me.meeshy.sdk.model.sleep.SleepRosterSnapshot
import me.meeshy.sdk.model.sleep.SleepState
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.SleepApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SleepSocketEventsManager
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketManager

/** Une annonce à faire défiler : « Awa : réveil à 7:05 » — [state] est l'état servi qui la porte. */
data class SleepNotice(val state: SleepState, val announcement: SleepAnnouncement) {
    val userId: String get() = state.userId
}

/** Ce que l'interface lit des états de sommeil des Proches qui me les partagent. */
interface SleepStore {
    /** Tous les états servis, par personne — un état expiré y reste jusqu'au prochain rattrapage, mais ne se lit plus. */
    val roster: StateFlow<SleepRoster>

    /** Les annonces de réveil, dans l'ordre du fil ; jamais rejouées à un nouvel abonné. */
    val notices: SharedFlow<SleepNotice>

    /** L'identité du compte connecté : mon propre état n'est jamais rangé comme celui d'un autre. */
    val viewerId: String?

    /** L'état BRUT d'une personne ; l'affichage le confronte à son expiration ([SleepState.isLiveAt]). */
    fun stateOf(userId: String?): Flow<SleepState?>
}

/** Où le dernier roster servi se range entre deux lancements ; une lecture ou une écriture qui échoue ne casse rien. */
interface SleepRosterCache {
    fun read(): SleepRosterSnapshot?

    /** `null` efface. */
    fun write(snapshot: SleepRosterSnapshot?)
}

/** Un fichier JSON privé de l'application : un seul compte à la fois, vidé au changement de compte. */
class FileSleepRosterCache(context: Context, private val json: Json) : SleepRosterCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): SleepRosterSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(SleepRosterSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: SleepRosterSnapshot?) {
        runCatching {
            if (snapshot == null || snapshot.items.isEmpty()) {
                file.delete()
            } else {
                file.writeText(json.encodeToString(SleepRosterSnapshot.serializer(), snapshot))
            }
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_sleep_roster.json"
    }
}

/** Les flux qui nourrissent le magasin — isolés pour que les tests les pilotent à la main. */
internal class SleepSources(
    val events: Flow<SleepEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<SleepState>?,
    val viewerId: () -> String?,
    val cache: SleepRosterCache,
    val now: () -> Long,
)

/**
 * LE SOMMEIL DÉDUIT, CÔTÉ LECTEUR (#18740) — le branchement de [SleepRoster], patron de `PhoneCallRepository` (#18753).
 *
 * `sleep:updated` (qui REMPLACE) / `sleep:cleared` s'appliquent dans l'ordre du fil ; à chaque socket accrochée, le
 * rattrapage (`GET /relations/sleep`) fait foi, sauf pour qui un événement a touché depuis. CACHE-FIRST : le dernier
 * roster servi est rangé par compte et se peint dès la construction, sans les états expirés. La déconnexion ou le
 * changement de compte vident tout, cache compris ([clear]).
 */
@Singleton
class SleepRepository internal constructor(
    private val sources: SleepSources,
    dispatcher: CoroutineDispatcher,
) : SleepStore, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: SleepApi,
        sockets: SleepSocketEventsManager,
        socketManager: SocketManager,
        sessionRepository: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        SleepSources(
            events = sockets.events,
            connected = socketManager.connectionState.map { it == SocketConnectionState.CONNECTED },
            snapshot = { (apiCall { api.snapshot() } as? NetworkResult.Success)?.data?.served(json) },
            viewerId = { sessionRepository.currentUserId },
            cache = FileSleepRosterCache(context, json),
            now = System::currentTimeMillis,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(restored())
    override val roster: StateFlow<SleepRoster> = _roster.asStateFlow()
    private val _notices = MutableSharedFlow<SleepNotice>(extraBufferCapacity = NOTICE_BUFFER)
    override val notices: SharedFlow<SleepNotice> = _notices.asSharedFlow()

    override val viewerId: String? get() = sources.viewerId()

    init {
        scope.launch { sources.events.collect(::receive) }
        scope.launch { sources.connected.distinctUntilChanged().filter { it }.collect { launch { catchUp() } } }
        scope.launch { roster.map { it.byUser }.distinctUntilChanged().collect(::persist) }
    }

    override fun stateOf(userId: String?): Flow<SleepState?> =
        roster.map { roster -> userId?.let(roster.byUser::get) }.distinctUntilChanged()

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filterNot { item -> item.userId == viewer }, mark) }
    }

    override suspend fun clear() {
        reduce { SleepRoster() }
        sources.cache.write(null)
    }

    private fun restored(): SleepRoster = sources.cache.read()?.restore(sources.viewerId(), sources.now()) ?: SleepRoster()

    private fun persist(byUser: Map<String, SleepState>) {
        val viewer = sources.viewerId() ?: return
        sources.cache.write(SleepRosterSnapshot.of(viewer, SleepRoster(byUser = byUser)))
    }

    /** Mon propre état n'entre ni dans le registre ni dans la pastille. */
    private fun receive(event: SleepEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event) }
        val announcement = event.announcement ?: return
        val updated = event as? SleepEvent.Updated ?: return
        _notices.tryEmit(SleepNotice(updated.state, announcement))
    }

    private fun reduce(transition: (SleepRoster) -> SleepRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }

    private companion object {
        const val NOTICE_BUFFER = 16
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SleepStoreModule {
    @Binds
    fun bindStore(repository: SleepRepository): SleepStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: SleepRepository): PerAccountCache
}
