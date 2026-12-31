package me.meeshy.sdk.relation

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.transform
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelativeStateBlock
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.model.relation.RelativeStatesAnswer
import me.meeshy.sdk.model.relation.RelativeStatesLaw
import me.meeshy.sdk.model.relation.RelativeStatesWave
import me.meeshy.sdk.model.relation.RelativeStatesWire
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.RelationsApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.net.withoutReplay
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketManager

/** D'où viennent les liens, l'agrégat et les signaux — isolés pour que les tests les pilotent à la main. */
internal class RelativeStatesSources(
    val connected: Flow<Boolean>,
    val raises: Flow<CircleRaise>,
    val viewerId: () -> String?,
    val viewerRole: () -> String?,
    val levels: suspend () -> Collection<RelationLevel>?,
    val aggregate: suspend (Set<RelativeStateKind>) -> NetworkResult<RelativeStatesWire>,
)

/**
 * LE RATTRAPAGE DES ÉTATS DE MES PROCHES (#26644, #26659), partagé par les treize magasins (batterie, sommeil, chute…).
 *
 * Chaque magasin demande [catchUps] QUAND se rattraper (chaque socket accrochée, et chaque élévation de lien qui ouvre son
 * état) et [read] CE qu'il doit appliquer. Un branchement coûte une lecture conditionnelle de mes liens, puis une seule
 * lecture des états qu'un lien ouvre — aucune quand rien n'est ouvert. Un bloc absent, ou une passerelle sans agrégat,
 * renvoie le magasin à sa route unitaire. Aucune de ces lectures n'est rejouée sur un refus : la connexion suivante les
 * redemande (#26657).
 *
 * Les positions partagées et mon propre partage restent hors d'ici : ils ne se conditionnent à aucun lien.
 */
@Singleton
class RelativeStatesReader internal constructor(
    private val sources: RelativeStatesSources,
    private val json: Json,
    dispatcher: CoroutineDispatcher,
) {
    @Inject
    constructor(
        api: RelationsApi,
        circles: AvatarCircleDirectory,
        socketManager: SocketManager,
        session: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        RelativeStatesSources(
            connected = socketManager.connectionState.map { it == SocketConnectionState.CONNECTED },
            raises = circles.raises,
            viewerId = { session.currentUserId },
            viewerRole = { session.currentUser.value?.role },
            levels = circles::revalidate,
            aggregate = { kinds -> apiCall { api.states(RelativeStatesWire.query(kinds)) } },
        ),
        json,
        dispatcher,
    )

    private val wave = RelativeStatesWave(
        scope = CoroutineScope(SupervisorJob() + dispatcher),
        viewer = sources.viewerId,
        viewerRole = sources.viewerRole,
        links = { withoutReplay { sources.levels() } },
        aggregate = { kinds -> answer(withoutReplay { sources.aggregate(kinds) }) },
    )

    /**
     * Les moments où l'état [kind] se rattrape : la connexion du socket, telle quelle, puis un front `faux → vrai` pour
     * chaque lien dont l'élévation vient d'ouvrir cet état — sans quoi l'état d'un nouveau Proche attendrait la connexion
     * suivante.
     */
    fun catchUps(kind: RelativeStateKind): Flow<Boolean> = merge(
        sources.connected,
        sources.raises.filter { kind in RelativeStatesLaw.opened(it.from, it.to) }.transform {
            emit(false)
            emit(true)
        },
    )

    /** L'instantané de l'état [kind], ou `null` quand le magasin doit garder ce qu'il montre. */
    suspend fun <T : Any> read(kind: RelativeStateKind, serializer: KSerializer<T>, unit: suspend () -> ApiResponse<T>): T? =
        when (val block = wave.block(kind)) {
            is RelativeStateBlock.Served -> json.blockOrNull(serializer, block.data) ?: readUnit(unit)
            RelativeStateBlock.ReadUnit -> readUnit(unit)
            RelativeStateBlock.Keep -> null
        }

    private suspend fun <T : Any> readUnit(unit: suspend () -> ApiResponse<T>): T? =
        (withoutReplay { apiCall { unit() } } as? NetworkResult.Success)?.data

    private fun answer(served: NetworkResult<RelativeStatesWire>): RelativeStatesAnswer = when (served) {
        is NetworkResult.Success -> RelativeStatesAnswer.Served(served.data.blocks())
        is NetworkResult.Failure -> refusal(served.error)
    }

    private fun refusal(error: ApiError): RelativeStatesAnswer = when {
        error.isOutOfReach -> RelativeStatesAnswer.Unreachable
        error.isUnknownRoute -> RelativeStatesAnswer.Unknown
        else -> RelativeStatesAnswer.Broken
    }
}
