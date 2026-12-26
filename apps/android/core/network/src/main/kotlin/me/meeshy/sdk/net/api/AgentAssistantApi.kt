package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NeverRetried
import me.meeshy.sdk.net.routes.ApiRoutesMe
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT

/** `PUT /me/agent` : l'interrupteur, et la version de politique LUE à l'écran. */
@Serializable
data class AgentSwitchBody(val granted: Boolean, val policyVersion: String)

/**
 * L'agent Meeshy en privé (`services/gateway/src/routes/me/agent.ts`, #24284). Chaque geste rend l'état complet. Un
 * geste que la personne attend ne se rejoue pas en silence ([NeverRetried]) : un 503 veut dire « l'agent ne répond
 * pas ». [deactivate] seul garde les réessais du transport : couper doit aboutir même sur un réseau qui trébuche.
 */
interface AgentAssistantApi {
    @GET(ApiRoutesMe.AGENT)
    suspend fun state(): ApiResponse<AgentAssistantState>

    @NeverRetried
    @PUT(ApiRoutesMe.AGENT)
    suspend fun activate(@Body body: AgentSwitchBody): ApiResponse<AgentAssistantState>

    @PUT(ApiRoutesMe.AGENT)
    suspend fun deactivate(@Body body: AgentSwitchBody): ApiResponse<AgentAssistantState>

    /** Une seule clé, `null` compris : un objet typé perdrait `language: null` au passage du `Json` du transport. */
    @NeverRetried
    @PATCH(ApiRoutesMe.AGENT_SETTINGS)
    suspend fun update(@Body body: JsonObject): ApiResponse<AgentAssistantState>

    @NeverRetried
    @POST(ApiRoutesMe.AGENT_FORGET)
    suspend fun forget(): ApiResponse<AgentAssistantState>
}

@Module
@InstallIn(SingletonComponent::class)
internal object AgentAssistantRoutesModule {
    @Provides
    fun providesAgentAssistantApi(api: MeeshyApi): AgentAssistantApi = api.service(AgentAssistantApi::class.java)
}
