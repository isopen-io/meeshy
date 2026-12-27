package me.meeshy.sdk.relation

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.net.GatheredRead
import me.meeshy.sdk.model.relation.GroupedOwnSettingsWire
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.OwnSettingsApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.SessionRepository

/**
 * Ce que je partage à tous, lu une fois pour les dix sections de mon profil (#26646) : batterie, sommeil, dispo pour un
 * appel… partaient chacune de leur côté à chaque ouverture.
 *
 * Un réglage demandé seul lit sa route, comme un bloc absent et comme une passerelle qui ne groupe pas (retenu pour la
 * session). Rien n'est gardé entre deux ouvertures : un accord retiré sur un autre appareil se voit à la suivante.
 */
@Singleton
class OwnSettingsReader internal constructor(
    private val viewerId: () -> String?,
    private val grouped: suspend (Set<OwnSettingsDomain>) -> NetworkResult<GroupedOwnSettingsWire>,
    private val json: Json,
    dispatcher: CoroutineDispatcher,
) {
    @Inject
    constructor(
        api: OwnSettingsApi,
        session: SessionRepository,
        json: Json,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        viewerId = { session.currentUserId },
        grouped = { domains -> apiCall { api.grouped(OwnSettingsDomain.query(domains)) } },
        json = json,
        dispatcher = dispatcher,
    )

    private sealed interface Block {
        data class Served(val data: JsonObject) : Block

        data class Refused(val error: ApiError) : Block
    }

    private val sections = GatheredRead<String?, OwnSettingsDomain, Block>(
        scope = CoroutineScope(SupervisorJob() + dispatcher),
    ) { _, domains -> readTogether(domains) }

    @Volatile
    private var groupingUnknown = false

    internal suspend fun <T : Any> read(
        domain: OwnSettingsDomain,
        serializer: KSerializer<T>,
        unit: suspend () -> ApiResponse<T>,
    ): NetworkResult<T> = when (val block = sections.ask(viewerId(), domain)) {
        is Block.Served -> json.blockOrNull(serializer, block.data)?.let { NetworkResult.Success(it) } ?: apiCall { unit() }
        is Block.Refused -> NetworkResult.Failure(block.error)
        null -> apiCall { unit() }
    }

    private suspend fun readTogether(domains: Set<OwnSettingsDomain>): Map<OwnSettingsDomain, Block> {
        if (domains.size < 2 || groupingUnknown) return emptyMap()
        return when (val answer = grouped(domains)) {
            is NetworkResult.Success -> answer.data.blocks().mapValues { Block.Served(it.value) }
            is NetworkResult.Failure -> {
                if (answer.error.isUnknownRoute) groupingUnknown = true
                if (answer.error.isOutOfReach) domains.associateWith { Block.Refused(answer.error) } else emptyMap()
            }
        }
    }
}
