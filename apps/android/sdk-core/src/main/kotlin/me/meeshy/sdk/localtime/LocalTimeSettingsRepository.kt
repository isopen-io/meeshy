package me.meeshy.sdk.localtime

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.localtime.LocalTimeEmitterSettingsBody
import me.meeshy.sdk.model.localtime.LocalTimeEmitterSettingsWire
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.LocalTimeApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.relation.OwnSettingsReader
import me.meeshy.sdk.session.PerAccountCache

/** Le réglage GLOBAL de l'émetteur (#18739) : « Partager mon heure locale avec mes Amis ». Pas de réglage par personne. */
interface LocalTimeSettingsGateway {
    /** `null` tant qu'il n'est pas connu. */
    val sharingEnabled: StateFlow<Boolean?>

    suspend fun loadSharing(): Boolean?

    /** Optimiste : pose la valeur, revient en arrière sur un refus. Rend `true` si la passerelle l'a prise. */
    suspend fun setSharing(enabled: Boolean): Boolean
}

/** Les appels REST — isolés pour que les tests les pilotent à la main. */
internal class LocalTimeSettingsCalls(
    val read: suspend () -> NetworkResult<LocalTimeEmitterSettingsWire>,
    val write: suspend (LocalTimeEmitterSettingsBody) -> NetworkResult<LocalTimeEmitterSettingsWire>,
)

@Singleton
class LocalTimeSettingsRepository internal constructor(
    private val calls: LocalTimeSettingsCalls,
) : LocalTimeSettingsGateway, PerAccountCache {

    @Inject
    constructor(api: LocalTimeApi, own: OwnSettingsReader) : this(
        LocalTimeSettingsCalls(
            read = { own.read(OwnSettingsDomain.TIME_ZONE, LocalTimeEmitterSettingsWire.serializer()) { api.emitterSettings() } },
            write = { body -> apiCall { api.setEmitterSettings(body) } },
        ),
    )

    private val _sharingEnabled = MutableStateFlow<Boolean?>(null)
    override val sharingEnabled: StateFlow<Boolean?> = _sharingEnabled.asStateFlow()

    override suspend fun loadSharing(): Boolean? {
        val served = calls.read().getOrNull()?.sharingEnabled ?: return _sharingEnabled.value
        _sharingEnabled.value = served
        return served
    }

    override suspend fun setSharing(enabled: Boolean): Boolean {
        val before = _sharingEnabled.value
        _sharingEnabled.value = enabled
        val served = calls.write(LocalTimeEmitterSettingsBody(enabled)).getOrNull()
        _sharingEnabled.value = served?.sharingEnabled ?: before
        return served != null
    }

    override suspend fun clear() {
        _sharingEnabled.value = null
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface LocalTimeSettingsModule {
    @Binds
    fun bindGateway(repository: LocalTimeSettingsRepository): LocalTimeSettingsGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: LocalTimeSettingsRepository): PerAccountCache
}
