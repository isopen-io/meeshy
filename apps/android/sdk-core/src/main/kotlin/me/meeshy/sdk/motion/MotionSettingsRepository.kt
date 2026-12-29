package me.meeshy.sdk.motion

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
import me.meeshy.sdk.model.motion.MotionEmitterSettingsBody
import me.meeshy.sdk.model.motion.MotionEmitterSettingsWire
import me.meeshy.sdk.model.motion.MotionPersonSettingsBody
import me.meeshy.sdk.model.motion.MotionPersonSettingsWire
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MotionApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.relation.LeveledSettings
import me.meeshy.sdk.relation.OwnSettingsReader
import me.meeshy.sdk.relation.PersonSettingsReader
import me.meeshy.sdk.session.PerAccountCache

/** Ce que je partage à une personne, avec le niveau qui décide si on peut le régler. */
data class MotionPersonSettings(val level: RelationLevel, val shared: Boolean)

/** Les réglages du mode de déplacement — côté émetteur (« Moi », la fiche et le profil d'un Sang). */
interface MotionSettingsGateway {
    /** « Partager mon mode de déplacement », pour tous : `null` tant qu'il n'est pas connu. */
    val sharingEnabled: StateFlow<Boolean?>

    suspend fun loadSharing(): Boolean?

    /** Optimiste : pose la valeur, revient en arrière sur un refus. Rend `true` si la passerelle l'a prise. */
    suspend fun setSharing(enabled: Boolean): Boolean

    /** `null` quand la passerelle refuse (sous le Sang) ou ne répond pas : rien ne se propose. */
    suspend fun personSettings(userId: String): MotionPersonSettings?

    suspend fun setShared(userId: String, shared: Boolean): Boolean
}

/** Les appels REST — isolés pour que les tests les pilotent à la main. */
internal class MotionSettingsCalls(
    val emitter: suspend () -> NetworkResult<MotionEmitterSettingsWire>,
    val setEmitter: suspend (MotionEmitterSettingsBody) -> NetworkResult<MotionEmitterSettingsWire>,
    val person: suspend (String) -> LeveledSettings<MotionPersonSettingsWire>?,
    val setPerson: suspend (String, MotionPersonSettingsBody) -> NetworkResult<MotionPersonSettingsWire>,
)

/**
 * LES RÉGLAGES DU MODE DE DÉPLACEMENT (#18742) : la coupure GLOBALE (active par défaut côté serveur, mais rien ne sort sans
 * accord par personne) et, Sang par Sang, l'accord STOCKÉ — jamais pré-coché, aucun verrou du Sang. Couper la coupure
 * globale arrête la lecture et efface l'état chez tous (serveur).
 */
@Singleton
class MotionSettingsRepository internal constructor(
    private val calls: MotionSettingsCalls,
) : MotionSettingsGateway, PerAccountCache {

    @Inject
    constructor(api: MotionApi, settings: PersonSettingsReader, own: OwnSettingsReader) : this(
        MotionSettingsCalls(
            emitter = { own.read(OwnSettingsDomain.MOTION, MotionEmitterSettingsWire.serializer()) { api.emitterSettings() } },
            setEmitter = { body -> apiCall { api.setEmitterSettings(body) } },
            person = { userId ->
                settings.read(userId, PersonSettingsDomain.MOTION, MotionPersonSettingsWire.serializer()) { api.personSettings(userId) }
            },
            setPerson = { userId, body -> settings.writing(userId) { apiCall { api.setPersonSettings(userId, body) } } },
        ),
    )

    private val _sharingEnabled = MutableStateFlow<Boolean?>(null)
    override val sharingEnabled: StateFlow<Boolean?> = _sharingEnabled.asStateFlow()

    override suspend fun loadSharing(): Boolean? {
        val served = calls.emitter().getOrNull()?.sharingEnabled ?: return _sharingEnabled.value
        _sharingEnabled.value = served
        return served
    }

    override suspend fun setSharing(enabled: Boolean): Boolean {
        val before = _sharingEnabled.value
        _sharingEnabled.value = enabled
        val served = calls.setEmitter(MotionEmitterSettingsBody(enabled)).getOrNull()
        _sharingEnabled.value = served?.sharingEnabled ?: if (served != null) enabled else before
        return served != null
    }

    override suspend fun personSettings(userId: String): MotionPersonSettings? {
        val (level, wire) = calls.person(userId) ?: return null
        return MotionPersonSettings(level, wire.shared)
    }

    override suspend fun setShared(userId: String, shared: Boolean): Boolean =
        calls.setPerson(userId, MotionPersonSettingsBody(shared = shared)).isSuccess

    override suspend fun clear() {
        _sharingEnabled.value = null
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MotionSettingsModule {
    @Binds
    fun bindGateway(repository: MotionSettingsRepository): MotionSettingsGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: MotionSettingsRepository): PerAccountCache
}
