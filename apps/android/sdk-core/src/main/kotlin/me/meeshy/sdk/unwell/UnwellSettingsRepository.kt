package me.meeshy.sdk.unwell

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.io.File
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.unwell.OwnUnwell
import me.meeshy.sdk.model.unwell.OwnUnwellSnapshot
import me.meeshy.sdk.model.unwell.UnwellClearAckWire
import me.meeshy.sdk.model.unwell.UnwellConsent
import me.meeshy.sdk.model.unwell.UnwellConsentGrantBody
import me.meeshy.sdk.model.unwell.UnwellConsentWire
import me.meeshy.sdk.model.unwell.UnwellConsentWithdrawBody
import me.meeshy.sdk.model.unwell.UnwellDeclareAckWire
import me.meeshy.sdk.model.unwell.UnwellDeclareBody
import me.meeshy.sdk.model.unwell.UnwellPersonSettingsBody
import me.meeshy.sdk.model.unwell.UnwellPersonSettingsWire
import me.meeshy.sdk.model.unwell.UnwellRefusal
import me.meeshy.sdk.model.unwell.UnwellShareOutcome
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.UnwellApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.relation.LeveledSettings
import me.meeshy.sdk.relation.OwnSettingsReader
import me.meeshy.sdk.relation.PersonSettingsReader
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository

/** Ce que je partage à une personne, avec le niveau qui décide si on peut le régler. */
data class UnwellPersonSettings(val level: RelationLevel, val shared: Boolean)

/** L'issue d'un accord ou d'un retrait. */
enum class UnwellConsentOutcome { ACCEPTED, MINOR, STALE_VERSION, BUSY, FAILED }

/** L'issue du geste (« Je ne me sens pas bien » ou « Ça va mieux »). */
enum class UnwellGestureOutcome { DONE, CONSENT_REQUIRED, BUSY, FAILED }

/** Mon propre état, rangé par compte. */
interface OwnUnwellCache {
    fun read(): OwnUnwellSnapshot?

    /** `null` efface. */
    fun write(snapshot: OwnUnwellSnapshot?)
}

class FileOwnUnwellCache(context: Context, private val json: Json) : OwnUnwellCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): OwnUnwellSnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(OwnUnwellSnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: OwnUnwellSnapshot?) {
        runCatching {
            if (snapshot == null) file.delete() else file.writeText(json.encodeToString(OwnUnwellSnapshot.serializer(), snapshot))
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_unwell_own.json"
    }
}

/** « Je ne me sens pas bien », côté émetteur : l'accord de « Moi », le geste, et le réglage par personne. */
interface UnwellSettingsGateway {
    /** L'accord GLOBAL : `null` tant qu'il n'est pas connu. */
    val consent: StateFlow<UnwellConsent?>

    /** Vrai une fois que la passerelle a refusé l'accord sous 15 ans déclarés. */
    val minorRefused: StateFlow<Boolean>

    /** Mon propre état, tel que l'accusé de ma déclaration le rend. Jamais rangé avec ceux des autres. */
    val own: StateFlow<OwnUnwell?>

    suspend fun loadConsent(): UnwellConsent?

    /** Optimiste : pose la valeur, revient en arrière sur un refus. L'accord envoie la `currentVersion` lue. */
    suspend fun setConsent(consented: Boolean): UnwellConsentOutcome

    /** Optimiste : l'état se pose avant la réponse, et s'en va sur un refus. */
    suspend fun declare(): UnwellGestureOutcome

    /** « Ça va mieux » — optimiste, revient sur un refus. */
    suspend fun better(): UnwellGestureOutcome

    suspend fun personSettings(userId: String): UnwellPersonSettings?

    /** `BUSY` : l'exclusion est déjà écrite, l'interrupteur ne revient pas ; réessayer. */
    suspend fun setShared(userId: String, shared: Boolean): UnwellShareOutcome
}

internal class UnwellSettingsCalls(
    val read: suspend () -> NetworkResult<UnwellConsentWire>,
    val grant: suspend (UnwellConsentGrantBody) -> NetworkResult<UnwellConsentWire>,
    val withdraw: suspend (UnwellConsentWithdrawBody) -> NetworkResult<UnwellConsentWire>,
    val declare: suspend (UnwellDeclareBody) -> NetworkResult<UnwellDeclareAckWire>,
    val clear: suspend () -> NetworkResult<UnwellClearAckWire>,
    val person: suspend (String) -> LeveledSettings<UnwellPersonSettingsWire>?,
    val setPerson: suspend (String, UnwellPersonSettingsBody) -> NetworkResult<UnwellPersonSettingsWire>,
    val viewerId: () -> String?,
    val cache: OwnUnwellCache,
    val nowMillis: () -> Long,
)

/**
 * L'ACCORD ET LE GESTE (#18749) : accord GLOBAL, explicite, versionné, jamais actif par défaut, refusé sous 15 ans déclarés
 * (`UNWELL_CONSENT_MINOR`). Une fois donné, chaque Sang est servi par défaut ; le retrait efface l'état chez tous. Le geste
 * est optimiste : l'état se pose avant la réponse et revient sur un refus.
 */
@Singleton
class UnwellSettingsRepository internal constructor(
    private val calls: UnwellSettingsCalls,
) : UnwellSettingsGateway, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: UnwellApi,
        settings: PersonSettingsReader,
        own: OwnSettingsReader,
        sessionRepository: SessionRepository,
        json: Json,
    ) : this(
        UnwellSettingsCalls(
            read = { own.read(OwnSettingsDomain.UNWELL, UnwellConsentWire.serializer()) { api.consent() } },
            grant = { body -> apiCall { api.grantConsent(body) } },
            withdraw = { body -> apiCall { api.withdrawConsent(body) } },
            declare = { body -> apiCall { api.declare(body) } },
            clear = { apiCall { api.clear() } },
            person = { userId ->
                settings.read(userId, PersonSettingsDomain.UNWELL, UnwellPersonSettingsWire.serializer()) { api.personSettings(userId) }
            },
            setPerson = { userId, body -> settings.writing(userId) { apiCall { api.setPersonSettings(userId, body) } } },
            viewerId = { sessionRepository.currentUserId },
            cache = FileOwnUnwellCache(context, json),
            nowMillis = System::currentTimeMillis,
        ),
    )

    private val _consent = MutableStateFlow<UnwellConsent?>(null)
    override val consent: StateFlow<UnwellConsent?> = _consent.asStateFlow()
    private val _minorRefused = MutableStateFlow(false)
    override val minorRefused: StateFlow<Boolean> = _minorRefused.asStateFlow()
    private val _own = MutableStateFlow(calls.cache.read()?.restore(calls.viewerId(), calls.nowMillis()))
    override val own: StateFlow<OwnUnwell?> = _own.asStateFlow()

    override suspend fun loadConsent(): UnwellConsent? {
        val served = calls.read().getOrNull()?.served() ?: return _consent.value
        _consent.value = served
        return served
    }

    override suspend fun setConsent(consented: Boolean): UnwellConsentOutcome {
        val before = _consent.value ?: loadConsent() ?: return UnwellConsentOutcome.FAILED
        val result = if (consented) grant(before) else withdraw(before)
        return when (result) {
            is NetworkResult.Success -> {
                _consent.value = result.data.served()
                if (!consented) setOwn(null)
                UnwellConsentOutcome.ACCEPTED
            }
            is NetworkResult.Failure -> refused(before, consented, UnwellRefusal.of(result.error.code))
        }
    }

    override suspend fun declare(): UnwellGestureOutcome {
        val before = _own.value
        val now = calls.nowMillis()
        setOwn(OwnUnwell(now, now + PROVISIONAL_MS))
        return when (val result = calls.declare(UnwellDeclareBody.unwell())) {
            is NetworkResult.Success -> {
                setOwn(result.data.own() ?: before)
                UnwellGestureOutcome.DONE
            }
            is NetworkResult.Failure -> {
                setOwn(before)
                gestureRefused(UnwellRefusal.of(result.error.code))
            }
        }
    }

    override suspend fun better(): UnwellGestureOutcome {
        val before = _own.value
        setOwn(null)
        return when (val result = calls.clear()) {
            is NetworkResult.Success -> UnwellGestureOutcome.DONE
            is NetworkResult.Failure -> {
                setOwn(before)
                gestureRefused(UnwellRefusal.of(result.error.code))
            }
        }
    }

    override suspend fun personSettings(userId: String): UnwellPersonSettings? {
        val (level, wire) = calls.person(userId) ?: return null
        return UnwellPersonSettings(level, wire.shared)
    }

    override suspend fun setShared(userId: String, shared: Boolean): UnwellShareOutcome =
        when (val result = calls.setPerson(userId, UnwellPersonSettingsBody(shared = shared))) {
            is NetworkResult.Success -> UnwellShareOutcome.SAVED
            is NetworkResult.Failure -> UnwellShareOutcome.of(succeeded = false, refusal = UnwellRefusal.of(result.error.code))
        }

    override suspend fun clear() {
        _consent.value = null
        _minorRefused.value = false
        _own.value = null
        calls.cache.write(null)
    }

    private fun setOwn(value: OwnUnwell?) {
        _own.value = value
        val viewer = calls.viewerId()
        calls.cache.write(if (value == null || viewer == null) null else OwnUnwellSnapshot(viewer, value))
    }

    private suspend fun grant(before: UnwellConsent): NetworkResult<UnwellConsentWire> {
        val version = before.currentVersion ?: return NetworkResult.Failure(ApiError("version inconnue"))
        _consent.value = UnwellConsent(Instant.ofEpochMilli(calls.nowMillis()).toString(), version, version)
        return calls.grant(UnwellConsentGrantBody.of(version))
    }

    private suspend fun withdraw(before: UnwellConsent): NetworkResult<UnwellConsentWire> {
        _consent.value = UnwellConsent(null, null, before.currentVersion)
        return calls.withdraw(UnwellConsentWithdrawBody.of())
    }

    /** Au retrait, `UNWELL_BUSY` arrive l'accord DÉJÀ effacé : on ne remet pas l'interrupteur, on invite à rejouer. */
    private suspend fun refused(before: UnwellConsent, consented: Boolean, refusal: UnwellRefusal?): UnwellConsentOutcome {
        if (!consented && refusal == UnwellRefusal.BUSY) {
            setOwn(null)
            return UnwellConsentOutcome.BUSY
        }
        _consent.value = before
        return when (refusal) {
            UnwellRefusal.MINOR -> {
                _minorRefused.value = true
                UnwellConsentOutcome.MINOR
            }
            UnwellRefusal.VERSION_STALE -> {
                loadConsent()
                UnwellConsentOutcome.STALE_VERSION
            }
            UnwellRefusal.BUSY -> UnwellConsentOutcome.BUSY
            else -> UnwellConsentOutcome.FAILED
        }
    }

    private suspend fun gestureRefused(refusal: UnwellRefusal?): UnwellGestureOutcome = when (refusal) {
        UnwellRefusal.CONSENT_REQUIRED -> {
            loadConsent()
            UnwellGestureOutcome.CONSENT_REQUIRED
        }
        UnwellRefusal.BUSY -> UnwellGestureOutcome.BUSY
        else -> UnwellGestureOutcome.FAILED
    }

    private companion object {
        /** L'état optimiste, le temps de l'accusé : la borne de 12 h du contrat. */
        const val PROVISIONAL_MS = 12 * 60 * 60 * 1_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface UnwellSettingsModule {
    @Binds
    fun bindGateway(repository: UnwellSettingsRepository): UnwellSettingsGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: UnwellSettingsRepository): PerAccountCache
}
