package me.meeshy.sdk.agent

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.model.agent.AgentGestureOutcome
import me.meeshy.sdk.model.agent.AgentSettingsChange
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.AgentAssistantApi
import me.meeshy.sdk.net.api.AgentSwitchBody
import me.meeshy.sdk.net.apiCall

/**
 * L'agent Meeshy côté REST (#24284) : lire l'état, activer ou couper, régler, oublier l'échange. Le service ne décide de
 * rien : la passerelle juge la disponibilité, l'accord et le quota, il traduit ses refus en issues typées.
 */
interface AgentAssistantProviding {
    /** `null` : la passerelle n'a pas rendu d'état lisible. */
    suspend fun state(): AgentAssistantState?

    /** L'accord sur la version LUE à l'écran ; ouvre aussi la conversation. */
    suspend fun activate(policyVersion: String): AgentGestureOutcome

    /** Marche même quand l'agent est indisponible. */
    suspend fun deactivate(policyVersion: String): AgentGestureOutcome

    suspend fun update(change: AgentSettingsChange): AgentGestureOutcome

    /** La conversation est supprimée des deux côtés ; l'accord et les réglages restent. */
    suspend fun forgetExchange(): AgentGestureOutcome
}

class AgentAssistantService @Inject constructor(private val api: AgentAssistantApi) : AgentAssistantProviding {

    override suspend fun state(): AgentAssistantState? = (apiCall { api.state() } as? NetworkResult.Success)?.data

    override suspend fun activate(policyVersion: String): AgentGestureOutcome =
        outcome { api.activate(AgentSwitchBody(granted = true, policyVersion = policyVersion)) }

    override suspend fun deactivate(policyVersion: String): AgentGestureOutcome =
        outcome { api.deactivate(AgentSwitchBody(granted = false, policyVersion = policyVersion)) }

    override suspend fun update(change: AgentSettingsChange): AgentGestureOutcome = outcome { api.update(change.body()) }

    override suspend fun forgetExchange(): AgentGestureOutcome = outcome { api.forget() }

    private suspend fun outcome(send: suspend () -> ApiResponse<AgentAssistantState>): AgentGestureOutcome =
        when (val result = apiCall { send() }) {
            is NetworkResult.Success -> AgentGestureOutcome.Saved(result.data)
            is NetworkResult.Failure -> refusalOf(result.error)
        }

    private fun refusalOf(error: ApiError): AgentGestureOutcome = when (error.httpStatus) {
        409 -> if (error.code == POLICY_MISMATCH) AgentGestureOutcome.PolicyChanged else AgentGestureOutcome.Busy
        429 -> AgentGestureOutcome.TooManyRequests
        503 -> AgentGestureOutcome.Unavailable
        else -> AgentGestureOutcome.Failed
    }

    private companion object {
        const val POLICY_MISMATCH = "CONSENT_POLICY_VERSION_MISMATCH"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface AgentAssistantModule {
    @Binds
    fun bindsAgentAssistant(service: AgentAssistantService): AgentAssistantProviding
}
