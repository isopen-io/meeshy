package me.meeshy.sdk.integrations

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import me.meeshy.sdk.model.integrations.ClientIntegrations
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.IntegrationsApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache

/** Les services tiers ouverts à cette plateforme ; [ClientIntegrations.NONE] tant qu'aucun ne se lit. */
public interface ClientIntegrationsProviding {
    public suspend fun integrations(): ClientIntegrations
}

/**
 * **Lues une fois par lancement, gardées en MÉMOIRE seulement** (#22989, miroir de `ClientIntegrationsService` d'iOS) : une
 * clé changée au serveur atteint l'appli au lancement suivant. Un échec rend [ClientIntegrations.NONE] et ne se mémorise
 * pas ; un changement de compte oublie tout, réponses en vol comprises.
 */
@Singleton
public class ClientIntegrationsService internal constructor(
    /** `null` : la passerelle n'a pas répondu. */
    private val fetch: suspend () -> ClientIntegrations?,
    private val scope: CoroutineScope,
) : ClientIntegrationsProviding, PerAccountCache {

    @Inject
    public constructor(api: IntegrationsApi) : this(
        fetch = { (apiCall { api.integrations() } as? NetworkResult.Success)?.data?.let(ClientIntegrations::from) },
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    )

    private val lock = Any()
    private var known: ClientIntegrations? = null
    private var inFlight: Deferred<ClientIntegrations?>? = null

    override suspend fun integrations(): ClientIntegrations {
        val asked = synchronized(lock) {
            known?.let { return it }
            inFlight ?: scope.async { fetch() }.also { inFlight = it }
        }
        val served = asked.await()
        synchronized(lock) {
            if (inFlight === asked) {
                inFlight = null
                known = served
            }
        }
        return served ?: ClientIntegrations.NONE
    }

    override suspend fun clear() {
        synchronized(lock) {
            known = null
            inFlight = null
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface ClientIntegrationsModule {
    @Binds
    fun bindIntegrations(service: ClientIntegrationsService): ClientIntegrationsProviding

    @Binds
    @IntoSet
    fun bindAccountCache(service: ClientIntegrationsService): PerAccountCache

    @Binds
    fun bindTransport(transport: OkHttpKlipyTransport): KlipyTransport

    @Binds
    fun bindCustomerId(store: StoredKlipyCustomerId): KlipyCustomerId

    @Binds
    fun bindKlipy(access: KlipyAccess): KlipyProviding

    @Binds
    fun bindMedia(resolver: KlipyMediaResolver): ProviderMediaResolving

    @Binds
    @IntoSet
    fun bindMediaCache(resolver: KlipyMediaResolver): PerAccountCache
}
