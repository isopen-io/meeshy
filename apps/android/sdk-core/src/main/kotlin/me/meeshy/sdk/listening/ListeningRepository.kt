package me.meeshy.sdk.listening

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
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
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.relation.ListeningEntry
import me.meeshy.sdk.model.relation.ListeningEvent
import me.meeshy.sdk.model.relation.ListeningRoster
import me.meeshy.sdk.model.relation.NowPlayingServed
import me.meeshy.sdk.model.relation.NowPlayingSnapshotWire
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.model.relation.served
import me.meeshy.sdk.net.api.RelationsApi
import me.meeshy.sdk.relation.RelativeStatesReader
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.NowPlayingSocketEventsManager

/** Ce que l'interface lit des écoutes de mes Proches et de mes Sangs. */
interface ListeningStore {
    val roster: StateFlow<ListeningRoster>

    /** L'écoute VIVANTE d'une personne ; elle s'éteint d'elle-même à son échéance. */
    fun entryOf(userId: String?): Flow<ListeningEntry?>
}

/** Les flux qui nourrissent le magasin — isolés pour que les tests les pilotent à la main. */
internal class ListeningSources(
    val events: Flow<ListeningEvent>,
    val connected: Flow<Boolean>,
    val snapshot: suspend () -> List<NowPlayingServed>?,
    val viewerId: () -> String?,
    val now: () -> Long,
)

/**
 * L'ÉCOUTE PARTAGÉE, CÔTÉ LECTEUR (#13934, #16686, vue Amis v2 A3) — le branchement de [ListeningRoster], patron de
 * `BloodDistanceRepository` et miroir de `ListeningCenter` iOS.
 *
 * `now-playing:changed` / `now-playing:cleared` s'appliquent dans l'ordre du fil ; à chaque socket accrochée, le
 * rattrapage (`GET /relations/now-playing`) fait foi, sauf pour qui un événement a touché depuis. Une écoute vit au plus
 * le TTL du contrat, comptée à l'horloge de l'appareil : le magasin se réveille à la prochaine échéance et l'éteint sans
 * attendre le serveur. Rien n'est gardé entre deux lancements (un état vit quinze minutes) ; la déconnexion ou le
 * changement de compte vident tout ([clear]).
 */
@Singleton
class ListeningRepository internal constructor(
    private val sources: ListeningSources,
    dispatcher: CoroutineDispatcher,
) : ListeningStore, PerAccountCache {

    @Inject
    constructor(
        api: RelationsApi,
        sockets: NowPlayingSocketEventsManager,
        states: RelativeStatesReader,
        sessionRepository: SessionRepository,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        ListeningSources(
            events = sockets.events,
            connected = states.catchUps(RelativeStateKind.NOW_PLAYING),
            snapshot = {
                states.read(RelativeStateKind.NOW_PLAYING, NowPlayingSnapshotWire.serializer()) { api.nowPlaying() }
                    ?.items?.mapNotNull { it.served() }
            },
            viewerId = { sessionRepository.currentUserId },
            now = System::currentTimeMillis,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _roster = MutableStateFlow(ListeningRoster())
    override val roster: StateFlow<ListeningRoster> = _roster.asStateFlow()

    init {
        scope.launch { sources.events.collect(::receive) }
        scope.launch { sources.connected.distinctUntilChanged().filter { it }.collect { launch { catchUp() } } }
        scope.launch { roster.map { it.nextDeadline }.distinctUntilChanged().collectLatest { expireAt(it) } }
    }

    override fun entryOf(userId: String?): Flow<ListeningEntry?> =
        roster.map { it.entryOf(userId, sources.now()) }.distinctUntilChanged()

    internal suspend fun catchUp() {
        val viewer = sources.viewerId()
        val mark = _roster.value.mark
        val items = sources.snapshot() ?: return
        if (sources.viewerId() != viewer) return
        reduce { it.reconcile(items.filterNot { item -> item.userId == viewer }, mark, sources.now()) }
    }

    override suspend fun clear() {
        reduce { ListeningRoster() }
    }

    private suspend fun expireAt(deadline: Long?) {
        if (deadline == null) return
        while (sources.now() < deadline) delay(deadline - sources.now())
        reduce { it.expired(sources.now()) }
    }

    /** Ma propre écoute n'entre jamais dans le registre. */
    private fun receive(event: ListeningEvent) {
        if (event.userId == sources.viewerId()) return
        reduce { it.apply(event, sources.now()) }
    }

    private fun reduce(transition: (ListeningRoster) -> ListeningRoster) {
        synchronized(_roster) { _roster.value = transition(_roster.value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface ListeningStoreModule {
    @Binds
    fun bindStore(repository: ListeningRepository): ListeningStore

    @Binds
    @IntoSet
    fun bindAccountCache(repository: ListeningRepository): PerAccountCache
}
