package me.meeshy.sdk.localtime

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
import me.meeshy.sdk.model.localtime.LocalTimeAnnouncement
import me.meeshy.sdk.model.localtime.LocalTimeEvent
import me.meeshy.sdk.model.localtime.LocalTimeRoster
import me.meeshy.sdk.model.localtime.LocalTimeRosterSnapshot
import me.meeshy.sdk.model.localtime.LocalTimeSnapshotWire
import me.meeshy.sdk.model.localtime.LocalTimeState
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.net.api.LocalTimeApi
import me.meeshy.sdk.relation.RelativeStatesReader
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.LocalTimeSocketEventsManager

/** Une annonce à faire défiler : « Awa est maintenant à l'heure de Tokyo » — [timeZone] est son NOUVEAU fuseau. */
data class LocalTimeNotice(val userId: String, val timeZone: String, val announcement: LocalTimeAnnouncement)

/** Ce que l'interface lit des fuseaux des Amis qui me les servent. */
interface LocalTimeStore {
    val roster: StateFlow<LocalTimeRoster>

    /** Les annonces de changement, dans l'ordre du fil ; jamais rejouées à un nouvel abonné. */
    val notices: SharedFlow<LocalTimeNotice>

    /** L'identité du compte connecté : mon propre fuseau ne m'est jamais montré. */
    val viewerId: String?

    fun timeZoneOf(userId: String?): Flow<String?>
}

/** Où le dernier roster servi se range entre deux lancements ; une lecture ou une écriture qui échoue ne casse rien. */
interface LocalTimeRosterCache {
    fun read(): LocalTimeRosterSnapshot?

    /** `null` efface. */
    fun write(snapshot: LocalTimeRosterSnapshot?)
}

/** Un fichier JSON privé de l'application : un seul compte à la fois, vidé au changement de compte. */
class FileLocalTimeRosterCache(context: Context, private val json: Json) : LocalTimeRosterCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): LocalTimeRosterSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(LocalTimeRosterSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: LocalTimeRosterSnapshot?) {
        runCatching {
            if (snapshot == null || snapshot.items.isEmpty()) {
                file.delete()
            } else {
                file.writeText(json.encodeToString(LocalTimeRosterSnapshot.serializer(), snapshot))
            }
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_local_time_roster.json"
    }
}

/** Les flux qui nourrissent le magasin — isolés pour que les tests les pilotent à la main. */
internal class LocalTimeSources(
    val events: Flow<LocalTimeEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<LocalTimeState>?,
    val viewerId: () -> String?,
    val cache: LocalTimeRosterCache,
)

/**
 * L'HEURE LOCALE, CÔTÉ AMI (#18739) — le branchement de [LocalTimeRoster], patron de `PhoneCallRepository` (#18753).
 *
 * `local-time:updated` (qui REMPLACE) / `local-time:cleared` s'appliquent dans l'ordre du fil ; à chaque socket
 * accrochée, le rattrapage (`GET /relations/local-times`) fait foi, sauf pour qui un événement a touché depuis.
 * CACHE-FIRST : le dernier roster servi est rangé par compte et se peint dès la construction, sans spinner. La
 * déconnexion ou le changement de compte vident tout, cache compris ([clear]).
 */
@Singleton
class LocalTimeRepository internal constructor(
    private val sources: LocalTimeSources,
    dispatcher: CoroutineDispatcher,
) : LocalTimeStore, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: LocalTimeApi,
        sockets: LocalTimeSocketEventsManager,
        states: RelativeStatesReader,
        sessionRepository: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        LocalTimeSources(
            events = sockets.events,
            connected = states.catchUps(RelativeStateKind.LOCAL_TIMES),
            snapshot = { states.read(RelativeStateKind.LOCAL_TIMES, LocalTimeSnapshotWire.serializer()) { api.snapshot() }?.served(json) },
            viewerId = { sessionRepository.currentUserId },
            cache = FileLocalTimeRosterCache(context, json),
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(restored())
    override val roster: StateFlow<LocalTimeRoster> = _roster.asStateFlow()
    private val _notices = MutableSharedFlow<LocalTimeNotice>(extraBufferCapacity = NOTICE_BUFFER)
    override val notices: SharedFlow<LocalTimeNotice> = _notices.asSharedFlow()

    override val viewerId: String? get() = sources.viewerId()

    init {
        scope.launch { sources.events.collect(::receive) }
        scope.launch { sources.connected.distinctUntilChanged().filter { it }.collect { launch { catchUp() } } }
        scope.launch { roster.map { it.byUser }.distinctUntilChanged().collect(::persist) }
    }

    override fun timeZoneOf(userId: String?): Flow<String?> =
        roster.map { it.timeZoneOf(userId) }.distinctUntilChanged()

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filterNot { item -> item.userId == viewer }, mark) }
    }

    override suspend fun clear() {
        reduce { LocalTimeRoster() }
        sources.cache.write(null)
    }

    private fun restored(): LocalTimeRoster = sources.cache.read()?.restore(sources.viewerId()) ?: LocalTimeRoster()

    private fun persist(byUser: Map<String, String>) {
        val viewer = sources.viewerId() ?: return
        sources.cache.write(LocalTimeRosterSnapshot.of(viewer, LocalTimeRoster(byUser = byUser)))
    }

    /** Mon propre fuseau ne m'est jamais montré : il n'entre ni dans le registre ni dans la pastille. */
    private fun receive(event: LocalTimeEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event) }
        val announcement = event.announcement ?: return
        val updated = event as? LocalTimeEvent.Updated ?: return
        _notices.tryEmit(LocalTimeNotice(event.userId, updated.state.timeZone, announcement))
    }

    private fun reduce(transition: (LocalTimeRoster) -> LocalTimeRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }

    private companion object {
        const val NOTICE_BUFFER = 16
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface LocalTimeStoreModule {
    @Binds
    fun bindStore(repository: LocalTimeRepository): LocalTimeStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: LocalTimeRepository): PerAccountCache
}
