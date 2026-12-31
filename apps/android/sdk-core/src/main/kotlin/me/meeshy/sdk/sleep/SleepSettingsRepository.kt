package me.meeshy.sdk.sleep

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
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.sleep.SleepConsent
import me.meeshy.sdk.model.sleep.SleepConsentGrantBody
import me.meeshy.sdk.model.sleep.SleepConsentWire
import me.meeshy.sdk.model.sleep.SleepConsentWithdrawBody
import me.meeshy.sdk.model.sleep.SleepPersonSettingsBody
import me.meeshy.sdk.model.sleep.SleepPersonSettingsWire
import me.meeshy.sdk.model.sleep.SleepRefusal
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.SleepApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.relation.LeveledSettings
import me.meeshy.sdk.relation.OwnSettingsReader
import me.meeshy.sdk.relation.PersonSettingsReader
import me.meeshy.sdk.session.PerAccountCache

/** Ce que je partage à une personne, avec le niveau qui décide si on peut le régler. */
data class SleepPersonSettings(val level: RelationLevel, val shared: Boolean)

/** L'issue d'un accord ou d'un retrait : pris, refusé sous 15 ans, texte changé entre-temps, ou échec. */
enum class SleepConsentOutcome { ACCEPTED, MINOR, STALE_VERSION, FAILED }

/** Les réglages du sommeil — côté émetteur (« Moi », la fiche et le profil d'une personne). */
interface SleepSettingsGateway {
    /** L'accord GLOBAL : `null` tant qu'il n'est pas connu. */
    val consent: StateFlow<SleepConsent?>

    suspend fun loadConsent(): SleepConsent?

    /** Optimiste : pose la valeur, revient en arrière sur un refus. L'accord envoie la `currentVersion` lue. */
    suspend fun setConsent(consented: Boolean): SleepConsentOutcome

    suspend fun personSettings(userId: String): SleepPersonSettings?

    suspend fun setShared(userId: String, shared: Boolean): Boolean
}

/** Les appels REST — isolés pour que les tests les pilotent à la main. */
internal class SleepSettingsCalls(
    val read: suspend () -> NetworkResult<SleepConsentWire>,
    val grant: suspend (SleepConsentGrantBody) -> NetworkResult<SleepConsentWire>,
    val withdraw: suspend (SleepConsentWithdrawBody) -> NetworkResult<SleepConsentWire>,
    val person: suspend (String) -> LeveledSettings<SleepPersonSettingsWire>?,
    val setPerson: suspend (String, SleepPersonSettingsBody) -> NetworkResult<SleepPersonSettingsWire>,
    val now: () -> String,
)

/**
 * L'ACCORD DU SOMMEIL (#18740) : explicite, versionné, propre au sommeil, jamais actif par défaut, refusé sous 15 ans
 * déclarés (`SLEEP_CONSENT_MINOR`). Le retrait est immédiat et efface l'état chez tous. Puis, personne par personne, seul
 * un accord stocké ouvre — au Proche comme au Sang.
 */
@Singleton
class SleepSettingsRepository internal constructor(
    private val calls: SleepSettingsCalls,
) : SleepSettingsGateway, PerAccountCache {

    @Inject
    constructor(api: SleepApi, settings: PersonSettingsReader, own: OwnSettingsReader) : this(
        SleepSettingsCalls(
            read = { own.read(OwnSettingsDomain.SLEEP, SleepConsentWire.serializer()) { api.consent() } },
            grant = { body -> apiCall { api.grantConsent(body) } },
            withdraw = { body -> apiCall { api.withdrawConsent(body) } },
            person = { userId ->
                settings.read(userId, PersonSettingsDomain.SLEEP, SleepPersonSettingsWire.serializer()) { api.personSettings(userId) }
            },
            setPerson = { userId, body -> settings.writing(userId) { apiCall { api.setPersonSettings(userId, body) } } },
            now = { Instant.now().toString() },
        ),
    )

    private val _consent = MutableStateFlow<SleepConsent?>(null)
    override val consent: StateFlow<SleepConsent?> = _consent.asStateFlow()

    override suspend fun loadConsent(): SleepConsent? {
        val served = calls.read().getOrNull()?.served() ?: return _consent.value
        _consent.value = served
        return served
    }

    override suspend fun setConsent(consented: Boolean): SleepConsentOutcome {
        val before = _consent.value ?: loadConsent() ?: return SleepConsentOutcome.FAILED
        val result = if (consented) grant(before) else withdraw(before)
        return when (result) {
            is NetworkResult.Success -> {
                _consent.value = result.data.served()
                SleepConsentOutcome.ACCEPTED
            }
            is NetworkResult.Failure -> refused(before, SleepRefusal.of(result.error.code))
        }
    }

    override suspend fun personSettings(userId: String): SleepPersonSettings? {
        val (level, wire) = calls.person(userId) ?: return null
        return SleepPersonSettings(level, wire.shared)
    }

    override suspend fun setShared(userId: String, shared: Boolean): Boolean =
        calls.setPerson(userId, SleepPersonSettingsBody(shared = shared)).isSuccess

    override suspend fun clear() {
        _consent.value = null
    }

    private suspend fun grant(before: SleepConsent): NetworkResult<SleepConsentWire> {
        val version = before.currentVersion ?: return NetworkResult.Failure(ApiError("version inconnue"))
        _consent.value = SleepConsent(calls.now(), version, version)
        return calls.grant(SleepConsentGrantBody.of(version))
    }

    private suspend fun withdraw(before: SleepConsent): NetworkResult<SleepConsentWire> {
        _consent.value = SleepConsent(null, null, before.currentVersion)
        return calls.withdraw(SleepConsentWithdrawBody.of())
    }

    private suspend fun refused(before: SleepConsent, refusal: SleepRefusal?): SleepConsentOutcome {
        _consent.value = before
        return when (refusal) {
            SleepRefusal.MINOR -> SleepConsentOutcome.MINOR
            SleepRefusal.VERSION_STALE -> {
                loadConsent()
                SleepConsentOutcome.STALE_VERSION
            }
            else -> SleepConsentOutcome.FAILED
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SleepSettingsModule {
    @Binds
    fun bindGateway(repository: SleepSettingsRepository): SleepSettingsGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: SleepSettingsRepository): PerAccountCache
}
