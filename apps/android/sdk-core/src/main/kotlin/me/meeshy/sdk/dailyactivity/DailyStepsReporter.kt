package me.meeshy.sdk.dailyactivity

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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.dailyactivity.DailyActivityRefusal
import me.meeshy.sdk.model.dailyactivity.DailyActivityReportAckWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityReportBody
import me.meeshy.sdk.model.dailyactivity.DailyStepsCounter
import me.meeshy.sdk.model.dailyactivity.DailyStepsReportPolicy
import me.meeshy.sdk.model.dailyactivity.DailyStepsSendOutcome
import me.meeshy.sdk.model.dailyactivity.StepsBaseline
import me.meeshy.sdk.model.dailyactivity.StepsSent
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.DailyActivityApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository

/** Rapporte mes pas du jour ; la passerelle seule décide qui les voit. */
interface DailyStepsReporting {
    /** Lit le podomètre et envoie si la règle le veut ; rend l'issue de l'envoi, `null` si rien n'est parti. */
    suspend fun report(foreground: Boolean): DailyStepsSendOutcome?
}

/** La base du jour, rangée sur l'appareil pour la journée seulement ; une lecture ou une écriture qui échoue ne casse rien. */
interface StepsBaselineStore {
    fun read(): StepsBaseline?

    /** `null` efface. */
    fun write(baseline: StepsBaseline?)
}

/** Un fichier JSON privé, dans `noBackupFilesDir` : il ne quitte jamais l'appareil. */
class FileStepsBaselineStore(context: Context, private val json: Json) : StepsBaselineStore {
    private val file = File(context.applicationContext.noBackupFilesDir, FILE_NAME)

    override fun read(): StepsBaseline? = runCatching {
        if (!file.exists()) return null
        json.decodeFromString(StepsBaseline.serializer(), file.readText())
    }.getOrNull()

    override fun write(baseline: StepsBaseline?) {
        runCatching {
            if (baseline == null) file.delete() else file.writeText(json.encodeToString(StepsBaseline.serializer(), baseline))
        }
    }

    private companion object {
        const val FILE_NAME = "meeshy_steps_baseline.json"
    }
}

/** Les branchements du rapporteur — isolés pour que les tests les pilotent à la main. */
internal class DailyStepsReporterPorts(
    val send: suspend (DailyActivityReportBody) -> NetworkResult<DailyActivityReportAckWire>,
    val viewerId: () -> String?,
    /** L'accord global COURANT ; `null` = inconnu, ce qui ne laisse rien partir. */
    val consentCurrent: suspend () -> Boolean?,
    /** Relire l'accord après un `ACTIVITY_CONSENT_REQUIRED`. */
    val reloadConsent: suspend () -> Unit,
    val source: StepCounterSource,
    val store: StepsBaselineStore,
    val now: () -> Long,
    val zone: () -> ZoneId,
)

/**
 * MES RAPPORTS DE PAS (#18750). La lecture n'a lieu que sous l'accord global COURANT, au premier plan, capteur et
 * autorisation présents ; le delta du jour et la décision d'envoyer sont PURS ([DailyStepsCounter],
 * [DailyStepsReportPolicy]). Sans accord, la base du jour est effacée : rien n'est gardé. Les envois passent un par un.
 */
@Singleton
class DailyStepsReporter internal constructor(
    private val ports: DailyStepsReporterPorts,
) : DailyStepsReporting, PerAccountCache {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        api: DailyActivityApi,
        settings: DailyActivitySettingsGateway,
        source: StepCounterSource,
        sessionRepository: SessionRepository,
        json: Json,
    ) : this(
        DailyStepsReporterPorts(
            send = { body -> apiCall { api.report(body) } },
            viewerId = { sessionRepository.currentUserId },
            consentCurrent = { (settings.consent.value ?: settings.loadConsent())?.isCurrent },
            reloadConsent = { settings.loadConsent() },
            source = source,
            store = FileStepsBaselineStore(context, json),
            now = System::currentTimeMillis,
            zone = ZoneId::systemDefault,
        ),
    )

    private val mutex = Mutex()

    @Volatile
    private var lastSent: StepsSent? = null

    override suspend fun report(foreground: Boolean): DailyStepsSendOutcome? = mutex.withLock {
        val viewer = ports.viewerId() ?: return@withLock null
        val consent = ports.consentCurrent()
        if (consent == false) forget()
        val source = ports.source
        if (!DailyStepsReportPolicy.mayReport(true, foreground, consent, source.available, source.permissionGranted())) return@withLock null
        val counter = source.read() ?: return@withLock null
        val now = ports.now()
        val zone = ports.zone()
        val reading = DailyStepsCounter.read(ports.store.read(), viewer, counter, now, zone)
        ports.store.write(reading.baseline)
        val body = DailyStepsReportPolicy.next(reading, lastSent, now, zone) ?: return@withLock null
        val outcome = when (val result = ports.send(body)) {
            is NetworkResult.Success -> DailyStepsSendOutcome.ACCEPTED
            is NetworkResult.Failure -> DailyStepsSendOutcome.of(DailyActivityRefusal.of(result.error.code))
        }
        lastSent = DailyStepsReportPolicy.afterSend(lastSent, body, outcome, now)
        if (outcome == DailyStepsSendOutcome.CONSENT_REQUIRED) ports.reloadConsent()
        outcome
    }

    override suspend fun clear() {
        mutex.withLock { forget() }
    }

    private fun forget() {
        lastSent = null
        ports.store.write(null)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface DailyStepsReporterModule {
    @Binds
    fun bindReporting(reporter: DailyStepsReporter): DailyStepsReporting

    @Binds
    @IntoSet
    fun bindAccountCache(reporter: DailyStepsReporter): PerAccountCache
}
