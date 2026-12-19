package me.meeshy.sdk.sleep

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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.sleep.DeviceSignal
import me.meeshy.sdk.model.sleep.SleepLedger
import me.meeshy.sdk.model.sleep.SleepRefusal
import me.meeshy.sdk.model.sleep.SleepReportAckWire
import me.meeshy.sdk.model.sleep.SleepReportBody
import me.meeshy.sdk.model.sleep.SleepReportPolicy
import me.meeshy.sdk.model.sleep.SleepSource
import me.meeshy.sdk.model.sleep.SleepStateValue
import me.meeshy.sdk.model.sleep.SleepTransition
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.SleepApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository

/** L'issue d'une correction à la main (« Je dors » / « Je suis réveillé·e »). */
enum class SleepCorrectionOutcome { SENT, CONSENT_REQUIRED, FAILED }

/** Ce que MON appareil fait du sommeil : il observe, déduit, rapporte — et la personne peut corriger. */
interface SleepReporting {
    /** Le dernier état que la passerelle a pris de MOI (déduit ou corrigé) ; jamais rangé avec ceux des autres. */
    val ownState: StateFlow<SleepTransition?>

    /** Un signal de l'appareil entre au registre, puis ce qui en découle part ([report]). */
    suspend fun record(signal: DeviceSignal)

    /** La charge lue À L'INSTANT corrige le registre (un signal manqué, processus tué), puis [report]. */
    suspend fun syncPower(pluggedNow: Boolean)

    /** Envoie les passages déduits en attente, dans l'ordre. Rend `true` si tout ce qui attendait est parti. */
    suspend fun report(): Boolean

    /** La correction manuelle, `source: 'manual'`, datée de maintenant. */
    suspend fun correct(state: SleepStateValue): SleepCorrectionOutcome
}

/** Où le registre se range entre deux processus ; une lecture ou une écriture qui échoue ne casse rien. */
interface SleepLedgerStore {
    fun read(): SleepLedger?

    /** `null` efface. */
    fun write(ledger: SleepLedger?)
}

/** Un fichier JSON privé de l'application : il ne quitte jamais l'appareil. */
class FileSleepLedgerStore(context: Context, private val json: Json) : SleepLedgerStore {
    private val file = File(context.applicationContext.filesDir, FILE_NAME)

    override fun read(): SleepLedger? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(SleepLedger.serializer(), file.readText())
    }.getOrNull()

    override fun write(ledger: SleepLedger?) {
        runCatching {
            if (ledger == null) file.delete() else file.writeText(json.encodeToString(SleepLedger.serializer(), ledger))
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_sleep_ledger.json"
    }
}

/** Les branchements du rapporteur — isolés pour que les tests les pilotent à la main. */
internal class SleepReporterPorts(
    val send: suspend (SleepReportBody) -> NetworkResult<SleepReportAckWire>,
    val signedIn: () -> Boolean,
    /** L'accord global COURANT ; `null` = inconnu, ce qui ne laisse rien partir. */
    val consentCurrent: suspend () -> Boolean?,
    val store: SleepLedgerStore,
    val now: () -> Long,
    val zone: () -> ZoneId,
)

/**
 * MES RAPPORTS DE SOMMEIL (#18740). La déduction est celle de [me.meeshy.sdk.model.sleep.SleepInference], sur le
 * registre de l'appareil ; rien ne part sans session ni accord global COURANT ([SleepReportPolicy.mayReport]). Un refus
 * pour l'âge du rapport (`SLEEP_REPORT_TOO_OLD` / `_IN_FUTURE`) écarte ce passage ; `SLEEP_BUSY`, un réseau absent ou
 * l'accord manquant gardent la file, qui repart au signal suivant. Les envois passent un par un ([Mutex]).
 */
@Singleton
class SleepReporter internal constructor(
    private val ports: SleepReporterPorts,
) : SleepReporting, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: SleepApi,
        settings: SleepSettingsGateway,
        sessionRepository: SessionRepository,
        json: Json,
    ) : this(
        SleepReporterPorts(
            send = { body -> apiCall { api.report(body) } },
            signedIn = { sessionRepository.currentUserId != null },
            consentCurrent = { (settings.consent.value ?: settings.loadConsent())?.isCurrent },
            store = FileSleepLedgerStore(context, json),
            now = System::currentTimeMillis,
            zone = ZoneId::systemDefault,
        ),
    )

    private val mutex = Mutex()
    private var ledger: SleepLedger = ports.store.read() ?: SleepLedger()
    private val _ownState = MutableStateFlow(ledger.lastSentTransition())
    override val ownState: StateFlow<SleepTransition?> = _ownState.asStateFlow()

    override suspend fun record(signal: DeviceSignal) {
        mutex.withLock { keep(ledger.recorded(signal, ports.now())) }
        report()
    }

    override suspend fun syncPower(pluggedNow: Boolean) {
        mutex.withLock { keep(ledger.withPower(pluggedNow, ports.now())) }
        report()
    }

    override suspend fun report(): Boolean = mutex.withLock {
        if (!SleepReportPolicy.mayReport(ports.signedIn(), ports.consentCurrent())) return@withLock false
        ledger.pending(ports.now(), ports.zone()).all { transition -> sendInferred(transition) }
    }

    override suspend fun correct(state: SleepStateValue): SleepCorrectionOutcome = mutex.withLock {
        if (!SleepReportPolicy.mayReport(ports.signedIn(), ports.consentCurrent())) return@withLock SleepCorrectionOutcome.CONSENT_REQUIRED
        val transition = SleepTransition(state, ports.now())
        when (val result = ports.send(SleepReportBody.of(state, transition.sinceMillis, SleepSource.MANUAL))) {
            is NetworkResult.Success -> {
                accept(transition)
                SleepCorrectionOutcome.SENT
            }
            is NetworkResult.Failure ->
                if (SleepRefusal.of(result.error.code) == SleepRefusal.CONSENT_REQUIRED) {
                    SleepCorrectionOutcome.CONSENT_REQUIRED
                } else {
                    SleepCorrectionOutcome.FAILED
                }
        }
    }

    override suspend fun clear() {
        mutex.withLock {
            ledger = SleepLedger()
            ports.store.write(null)
            _ownState.value = null
        }
    }

    /** `true` : envoyé, ou écarté pour toujours ; `false` : la file s'arrête là et repartira. */
    private suspend fun sendInferred(transition: SleepTransition): Boolean =
        when (val result = ports.send(SleepReportBody.of(transition.state, transition.sinceMillis, SleepSource.INFERRED))) {
            is NetworkResult.Success -> {
                accept(transition)
                true
            }
            is NetworkResult.Failure -> {
                val dropped = SleepRefusal.of(result.error.code)?.dropsReport == true
                if (dropped) keep(ledger.sent(transition))
                dropped
            }
        }

    private fun accept(transition: SleepTransition) {
        keep(ledger.sent(transition))
        _ownState.value = transition
    }

    private fun keep(next: SleepLedger) {
        ledger = next
        ports.store.write(next)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SleepReporterModule {
    @Binds
    fun bindReporting(reporter: SleepReporter): SleepReporting

    @Binds
    @IntoSet
    fun bindAccountCache(reporter: SleepReporter): PerAccountCache
}
