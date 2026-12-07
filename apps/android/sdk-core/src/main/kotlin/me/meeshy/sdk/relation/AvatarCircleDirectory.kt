package me.meeshy.sdk.relation

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.avatar.AvatarCircleLevels
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLevelRaisedEvent
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.RelationSocketEventsManager

/** Ce que les avatars lisent des cercles de mes liens : la pastille en bas à gauche (#20178). */
interface AvatarCircleStore {
    val levels: StateFlow<AvatarCircleLevels>

    /** Le cercle à peindre sur l'avatar de [userId] ; `null` hors cercle. */
    fun levelOf(userId: String?): Flow<RelationLevel?> = levels.map { it.level(userId) }.distinctUntilChanged()
}

/** Les flux qui nourrissent l'annuaire — isolés pour que les tests les pilotent à la main. */
internal class AvatarCircleSources(
    val viewer: Flow<String?>,
    val cached: suspend () -> List<RelationLink>?,
    val fresh: suspend () -> List<RelationLink>?,
    val raised: Flow<RelationLevelRaisedEvent>,
)

/**
 * LES CERCLES DE MES LIENS, REMIS À TOUS LES AVATARS (#20178) — miroir d'`AvatarCircleDirectory` (iOS). Une fois par compte
 * connecté : le cache que « Mes cercles » garde d'abord, puis une revalidation (`GET /relations`), puis chaque élévation
 * reçue en direct (`relation:level-raised`). Aucune cellule de liste n'appelle le réseau : elles lisent cette table. Un
 * autre compte repart de zéro ; la déconnexion vide tout ([clear]).
 */
@Singleton
class AvatarCircleDirectory internal constructor(
    private val sources: AvatarCircleSources,
    dispatcher: CoroutineDispatcher,
) : AvatarCircleStore, PerAccountCache {

    /**
     * [gateway] par [Provider] : l'annuaire est un [PerAccountCache], donc tiré par le démontage de session — le dépôt des
     * cercles (amis, file, profils) n'est résolu qu'au premier chargement, jamais dans ce graphe.
     */
    @Inject
    constructor(
        gateway: Provider<CirclesGateway>,
        sockets: RelationSocketEventsManager,
        sessionRepository: SessionRepository,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        AvatarCircleSources(
            viewer = sessionRepository.currentUser.map { it?.id },
            cached = { gateway.get().cachedLinks() },
            fresh = { (gateway.get().refreshLinks() as? NetworkResult.Success)?.data },
            raised = sockets.levelRaised,
        ),
        dispatcher,
    )

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val _levels = MutableStateFlow(AvatarCircleLevels.NONE)
    override val levels: StateFlow<AvatarCircleLevels> = _levels.asStateFlow()

    @Volatile
    private var viewerId: String? = null

    init {
        scope.launch { sources.viewer.distinctUntilChanged().collectLatest { load(it) } }
        scope.launch {
            sources.raised.collect { event ->
                val viewer = viewerId ?: return@collect
                reduce { it.raised(event, viewer) }
            }
        }
    }

    override suspend fun clear() {
        reduce { AvatarCircleLevels.NONE }
    }

    private suspend fun load(viewer: String?) {
        viewerId = viewer?.takeIf { it.isNotEmpty() }
        reduce { AvatarCircleLevels.NONE }
        val current = viewerId ?: return
        quietly { sources.cached() }?.let { links -> publish(links, current) }
        quietly { sources.fresh() }?.let { links -> publish(links, current) }
    }

    private fun publish(links: List<RelationLink>, viewer: String) {
        if (viewerId != viewer) return
        reduce { AvatarCircleLevels.of(links, viewer) }
    }

    private fun reduce(transition: (AvatarCircleLevels) -> AvatarCircleLevels) {
        synchronized(_levels) { _levels.value = transition(_levels.value) }
    }

    private suspend fun <T> quietly(block: suspend () -> T): T? = try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface AvatarCircleStoreModule {
    @Binds
    fun bindStore(directory: AvatarCircleDirectory): AvatarCircleStore

    @Binds
    @IntoSet
    fun bindAccountCache(directory: AvatarCircleDirectory): PerAccountCache
}
