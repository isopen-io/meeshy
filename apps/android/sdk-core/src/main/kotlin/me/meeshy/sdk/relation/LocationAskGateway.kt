package me.meeshy.sdk.relation

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import me.meeshy.sdk.model.relation.LocationAskBody
import me.meeshy.sdk.model.relation.LocationAskOutcome
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.RelationsApi
import me.meeshy.sdk.net.apiCall

/**
 * « Tu es où ? » côté demandeur (#23317), iso `LocationAskServiceProviding.ask` : la passerelle juge la paire (dès Ami), le
 * délai de 30 minutes et le blocage ; ce port ne rejuge rien et rend ce qu'elle a dit. La position jointe, la réception de
 * la demande et la réponse Oui / Non sont l'affaire de #23305.
 */
fun interface LocationAskGateway {
    suspend fun ask(userId: String): LocationAskOutcome

    companion object {
        /** Rien ne part : pour les aperçus et les témoins qui ne parlent pas à la passerelle. */
        val NONE: LocationAskGateway = LocationAskGateway { LocationAskOutcome.FAILED }
    }
}

/** `POST /relations/:userId/location/ask`, sans position jointe. */
class RelationsLocationAskGateway @Inject constructor(
    private val api: RelationsApi,
) : LocationAskGateway {
    override suspend fun ask(userId: String): LocationAskOutcome =
        when (val served = apiCall { api.askLocation(userId, LocationAskBody()) }) {
            is NetworkResult.Success -> LocationAskOutcome.ASKED
            is NetworkResult.Failure -> LocationAskOutcome.ofRefusal(served.error.code, served.error.httpStatus)
        }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class LocationAskGatewayModule {
    @Binds
    abstract fun bindLocationAskGateway(gateway: RelationsLocationAskGateway): LocationAskGateway
}
