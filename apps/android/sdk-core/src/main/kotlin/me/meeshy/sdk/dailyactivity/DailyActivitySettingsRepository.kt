package me.meeshy.sdk.dailyactivity

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsent
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentGrantBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentWithdrawBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonSettingsBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonSettingsWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityRefusal
import me.meeshy.sdk.model.dailyactivity.DailyActivityShareOutcome
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.DailyActivityApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.relation.LeveledSettings
import me.meeshy.sdk.relation.OwnSettingsReader
import me.meeshy.sdk.relation.PersonSettingsReader
import me.meeshy.sdk.session.PerAccountCache

/** Ce que je partage à une personne, avec le niveau qui décide si on peut le régler. */
data class DailyActivityPersonSettings(val level: RelationLevel, val shared: Boolean)

/** L'issue d'un accord ou d'un retrait. */
enum class DailyActivityConsentOutcome { ACCEPTED, MINOR, STALE_VERSION, BUSY, FAILED }

/** Mes pas du jour, côté émetteur : l'accord de « Moi » et le réglage par personne. */
interface DailyActivitySettingsGateway {
    /** L'accord GLOBAL : `null` tant qu'il n'est pas connu. */
    val consent: StateFlow<DailyActivityConsent?>

    /** Vrai une fois que la passerelle a refusé l'accord sous 15 ans déclarés. */
    val minorRefused: StateFlow<Boolean>

    suspend fun loadConsent(): DailyActivityConsent?

    /** Optimiste : pose la valeur, revient en arrière sur un refus. L'accord envoie la `currentVersion` lue. */
    suspend fun setConsent(consented: Boolean): DailyActivityConsentOutcome

    suspend fun personSettings(userId: String): DailyActivityPersonSettings?

    /** `BUSY` : l'exclusion est déjà écrite, l'interrupteur ne revient pas ; réessayer. */
    suspend fun setShared(userId: String, shared: Boolean): DailyActivityShareOutcome
}

internal class DailyActivitySettingsCalls(
    val read: suspend () -> NetworkResult<DailyActivityConsentWire>,
    val grant: suspend (DailyActivityConsentGrantBody) -> NetworkResult<DailyActivityConsentWire>,
    val withdraw: suspend (DailyActivityConsentWithdrawBody) -> NetworkResult<DailyActivityConsentWire>,
    val person: suspend (String) -> LeveledSettings<DailyActivityPersonSettingsWire>?,
    val setPerson: suspend (String, DailyActivityPersonSettingsBody) -> NetworkResult<DailyActivityPersonSettingsWire>,
    val nowMillis: () -> Long,
)

/**
 * L'ACCORD (#18750) : GLOBAL, explicite, versionné, PROPRE aux pas (jamais celui de la chute, du sommeil ni du malaise),
 * jamais actif par défaut, refusé sous 15 ans déclarés (`ACTIVITY_CONSENT_MINOR`). Une fois donné, chaque Sang est servi
 * par défaut ; le retrait ferme la collecte et efface l'état chez tous.
 */
@Singleton
class DailyActivitySettingsRepository internal constructor(
    private val calls: DailyActivitySettingsCalls,
) : DailyActivitySettingsGateway, PerAccountCache {

    @Inject
    constructor(api: DailyActivityApi, settings: PersonSettingsReader, own: OwnSettingsReader) : this(
        DailyActivitySettingsCalls(
            read = { own.read(OwnSettingsDomain.ACTIVITY, DailyActivityConsentWire.serializer()) { api.consent() } },
            grant = { body -> apiCall { api.grantConsent(body) } },
            withdraw = { body -> apiCall { api.withdrawConsent(body) } },
            person = { userId ->
                settings.read(userId, PersonSettingsDomain.ACTIVITY, DailyActivityPersonSettingsWire.serializer()) { api.personSettings(userId) }
            },
            setPerson = { userId, body -> settings.writing(userId) { apiCall { api.setPersonSettings(userId, body) } } },
            nowMillis = System::currentTimeMillis,
        ),
    )

    private val _consent = MutableStateFlow<DailyActivityConsent?>(null)
    override val consent: StateFlow<DailyActivityConsent?> = _consent.asStateFlow()
    private val _minorRefused = MutableStateFlow(false)
    override val minorRefused: StateFlow<Boolean> = _minorRefused.asStateFlow()

    override suspend fun loadConsent(): DailyActivityConsent? {
        val served = calls.read().getOrNull()?.served() ?: return _consent.value
        _consent.value = served
        return served
    }

    override suspend fun setConsent(consented: Boolean): DailyActivityConsentOutcome {
        val before = _consent.value ?: loadConsent() ?: return DailyActivityConsentOutcome.FAILED
        val result = if (consented) grant(before) else withdraw(before)
        return when (result) {
            is NetworkResult.Success -> {
                _consent.value = result.data.served()
                DailyActivityConsentOutcome.ACCEPTED
            }
            is NetworkResult.Failure -> refused(before, consented, DailyActivityRefusal.of(result.error.code))
        }
    }

    override suspend fun personSettings(userId: String): DailyActivityPersonSettings? {
        val (level, wire) = calls.person(userId) ?: return null
        return DailyActivityPersonSettings(level, wire.shared)
    }

    override suspend fun setShared(userId: String, shared: Boolean): DailyActivityShareOutcome =
        when (val result = calls.setPerson(userId, DailyActivityPersonSettingsBody(shared = shared))) {
            is NetworkResult.Success -> DailyActivityShareOutcome.SAVED
            is NetworkResult.Failure -> DailyActivityShareOutcome.of(succeeded = false, refusal = DailyActivityRefusal.of(result.error.code))
        }

    override suspend fun clear() {
        _consent.value = null
        _minorRefused.value = false
    }

    private suspend fun grant(before: DailyActivityConsent): NetworkResult<DailyActivityConsentWire> {
        val version = before.currentVersion ?: return NetworkResult.Failure(ApiError("version inconnue"))
        _consent.value = DailyActivityConsent(Instant.ofEpochMilli(calls.nowMillis()).toString(), version, version)
        return calls.grant(DailyActivityConsentGrantBody.of(version))
    }

    private suspend fun withdraw(before: DailyActivityConsent): NetworkResult<DailyActivityConsentWire> {
        _consent.value = DailyActivityConsent(null, null, before.currentVersion)
        return calls.withdraw(DailyActivityConsentWithdrawBody.of())
    }

    /** Au retrait, `ACTIVITY_BUSY` arrive l'accord DÉJÀ effacé : on ne remet pas l'interrupteur, on invite à rejouer. */
    private suspend fun refused(before: DailyActivityConsent, consented: Boolean, refusal: DailyActivityRefusal?): DailyActivityConsentOutcome {
        if (!consented && refusal == DailyActivityRefusal.BUSY) return DailyActivityConsentOutcome.BUSY
        _consent.value = before
        return when (refusal) {
            DailyActivityRefusal.MINOR -> {
                _minorRefused.value = true
                DailyActivityConsentOutcome.MINOR
            }
            DailyActivityRefusal.VERSION_STALE -> {
                loadConsent()
                DailyActivityConsentOutcome.STALE_VERSION
            }
            DailyActivityRefusal.BUSY -> DailyActivityConsentOutcome.BUSY
            else -> DailyActivityConsentOutcome.FAILED
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface DailyActivitySettingsModule {
    @Binds
    fun bindGateway(repository: DailyActivitySettingsRepository): DailyActivitySettingsGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: DailyActivitySettingsRepository): PerAccountCache
}
