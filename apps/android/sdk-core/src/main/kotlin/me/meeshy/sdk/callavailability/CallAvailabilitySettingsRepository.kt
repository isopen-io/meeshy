package me.meeshy.sdk.callavailability

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.io.File
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.callavailability.CallAvailabilityClearAckWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityDuration
import me.meeshy.sdk.model.callavailability.CallAvailabilityMineWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonSettingsBody
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonSettingsWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityPresentation
import me.meeshy.sdk.model.callavailability.CallAvailabilityRefusal
import me.meeshy.sdk.model.callavailability.CallAvailabilitySetAckWire
import me.meeshy.sdk.model.callavailability.CallAvailabilitySetBody
import me.meeshy.sdk.model.callavailability.CallAvailabilityShareOutcome
import me.meeshy.sdk.model.callavailability.OwnCallAvailability
import me.meeshy.sdk.model.callavailability.OwnCallAvailabilitySnapshot
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.CallAvailabilityApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.relation.LeveledSettings
import me.meeshy.sdk.relation.OwnSettingsReader
import me.meeshy.sdk.relation.PersonSettingsReader
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository

/** Ce que je montre à une personne, avec le niveau qui décide si on peut le régler. */
data class CallAvailabilityPersonSettings(val level: RelationLevel, val shared: Boolean)

/** L'issue du geste (« 1 heure », « Ce soir » ou « Plus dispo »). */
enum class CallAvailabilityGestureOutcome { DONE, BUSY, FAILED }

/** MON statut, rangé par compte. */
interface OwnCallAvailabilityCache {
    fun read(): OwnCallAvailabilitySnapshot?

    /** `null` efface. */
    fun write(snapshot: OwnCallAvailabilitySnapshot?)
}

class FileOwnCallAvailabilityCache(context: Context, private val json: Json) : OwnCallAvailabilityCache {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): OwnCallAvailabilitySnapshot? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(OwnCallAvailabilitySnapshot.serializer(), file.readText())
    }.getOrNull()

    override fun write(snapshot: OwnCallAvailabilitySnapshot?) {
        runCatching {
            if (snapshot == null) file.delete() else file.writeText(json.encodeToString(OwnCallAvailabilitySnapshot.serializer(), snapshot))
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_call_availability_own.json"
    }
}

/** « Dispo pour un appel », côté émetteur : la pose et l'extinction dans « Moi », et l'exclusion par personne. */
interface CallAvailabilitySettingsGateway {
    /** MON statut, cache d'abord, relu sur chacun de mes appareils. Jamais rangé avec ceux des autres. */
    val own: StateFlow<OwnCallAvailability?>

    /** `GET /me/call-availability` : mon statut posé depuis un autre appareil se reflète ici. */
    suspend fun loadMine(): OwnCallAvailability?

    /** Optimiste : le statut se pose (ou sa fin se remplace) avant la réponse, et revient sur un refus. */
    suspend fun set(duration: CallAvailabilityDuration): CallAvailabilityGestureOutcome

    /** « Plus dispo » — optimiste, revient sur un refus. */
    suspend fun end(): CallAvailabilityGestureOutcome

    suspend fun personSettings(userId: String): CallAvailabilityPersonSettings?

    /** `BUSY` : l'exclusion est déjà écrite, l'interrupteur ne revient pas ; réessayer. */
    suspend fun setShared(userId: String, shared: Boolean): CallAvailabilityShareOutcome
}

internal class CallAvailabilitySettingsCalls(
    val set: suspend (CallAvailabilitySetBody) -> NetworkResult<CallAvailabilitySetAckWire>,
    val clear: suspend () -> NetworkResult<CallAvailabilityClearAckWire>,
    val mine: suspend () -> NetworkResult<CallAvailabilityMineWire>,
    val person: suspend (String) -> LeveledSettings<CallAvailabilityPersonSettingsWire>?,
    val setPerson: suspend (String, CallAvailabilityPersonSettingsBody) -> NetworkResult<CallAvailabilityPersonSettingsWire>,
    val viewerId: () -> String?,
    val cache: OwnCallAvailabilityCache,
    val nowMillis: () -> Long,
    val zone: () -> ZoneId,
)

/**
 * LA POSE ET L'EXTINCTION (#18743) : le geste vaut accord, aucun accord global. Une durée FERMÉE et le fuseau IANA de
 * l'appareil (« Ce soir » s'arrête à SON minuit) ; reposer pendant un statut en cours n'en remplace que la fin. Optimiste :
 * le statut s'affiche avant la réponse et revient sur un refus.
 */
@Singleton
class CallAvailabilitySettingsRepository internal constructor(
    private val calls: CallAvailabilitySettingsCalls,
) : CallAvailabilitySettingsGateway, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: CallAvailabilityApi,
        settings: PersonSettingsReader,
        own: OwnSettingsReader,
        sessionRepository: SessionRepository,
        json: Json,
    ) : this(
        CallAvailabilitySettingsCalls(
            set = { body -> apiCall { api.set(body) } },
            clear = { apiCall { api.clear() } },
            mine = { own.read(OwnSettingsDomain.CALL_AVAILABILITY, CallAvailabilityMineWire.serializer()) { api.mine() } },
            person = { userId ->
                settings.read(userId, PersonSettingsDomain.CALL_AVAILABILITY, CallAvailabilityPersonSettingsWire.serializer()) { api.personSettings(userId) }
            },
            setPerson = { userId, body -> settings.writing(userId) { apiCall { api.setPersonSettings(userId, body) } } },
            viewerId = { sessionRepository.currentUserId },
            cache = FileOwnCallAvailabilityCache(context, json),
            nowMillis = System::currentTimeMillis,
            zone = ZoneId::systemDefault,
        ),
    )

    private val _own = MutableStateFlow(calls.cache.read()?.restore(calls.viewerId(), calls.nowMillis()))
    override val own: StateFlow<OwnCallAvailability?> = _own.asStateFlow()

    override suspend fun loadMine(): OwnCallAvailability? {
        val viewer = calls.viewerId()
        val served = calls.mine().getOrNull() ?: return _own.value
        if (calls.viewerId() != viewer) return _own.value
        setOwn(served.own())
        return _own.value
    }

    override suspend fun set(duration: CallAvailabilityDuration): CallAvailabilityGestureOutcome {
        val before = _own.value
        val now = calls.nowMillis()
        val zone = calls.zone()
        val since = before?.takeIf { it.isLive(now) }?.sinceMillis ?: now
        setOwn(OwnCallAvailability(since, CallAvailabilityPresentation.provisionalEnd(duration, now, zone)))
        return when (val result = calls.set(CallAvailabilitySetBody.of(duration, zone.id))) {
            is NetworkResult.Success -> {
                setOwn(result.data.own() ?: before)
                CallAvailabilityGestureOutcome.DONE
            }
            is NetworkResult.Failure -> {
                setOwn(before)
                outcomeOf(CallAvailabilityRefusal.of(result.error.code))
            }
        }
    }

    override suspend fun end(): CallAvailabilityGestureOutcome {
        val before = _own.value
        setOwn(null)
        return when (val result = calls.clear()) {
            is NetworkResult.Success -> CallAvailabilityGestureOutcome.DONE
            is NetworkResult.Failure -> {
                setOwn(before)
                outcomeOf(CallAvailabilityRefusal.of(result.error.code))
            }
        }
    }

    override suspend fun personSettings(userId: String): CallAvailabilityPersonSettings? {
        val (level, wire) = calls.person(userId) ?: return null
        return CallAvailabilityPersonSettings(level, wire.shared)
    }

    override suspend fun setShared(userId: String, shared: Boolean): CallAvailabilityShareOutcome =
        when (val result = calls.setPerson(userId, CallAvailabilityPersonSettingsBody(shared = shared))) {
            is NetworkResult.Success -> CallAvailabilityShareOutcome.SAVED
            is NetworkResult.Failure -> CallAvailabilityShareOutcome.of(succeeded = false, refusal = CallAvailabilityRefusal.of(result.error.code))
        }

    override suspend fun clear() {
        _own.value = null
        calls.cache.write(null)
    }

    private fun setOwn(value: OwnCallAvailability?) {
        _own.value = value
        val viewer = calls.viewerId()
        calls.cache.write(if (value == null || viewer == null) null else OwnCallAvailabilitySnapshot(viewer, value))
    }

    private fun outcomeOf(refusal: CallAvailabilityRefusal?): CallAvailabilityGestureOutcome =
        if (refusal == CallAvailabilityRefusal.BUSY) CallAvailabilityGestureOutcome.BUSY else CallAvailabilityGestureOutcome.FAILED
}

@Module
@InstallIn(SingletonComponent::class)
internal interface CallAvailabilitySettingsModule {
    @Binds
    fun bindGateway(repository: CallAvailabilitySettingsRepository): CallAvailabilitySettingsGateway

    @Binds
    @IntoSet
    fun bindAccountCache(repository: CallAvailabilitySettingsRepository): PerAccountCache
}
