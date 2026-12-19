package me.meeshy.sdk.motion

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.model.motion.MotionReading
import me.meeshy.sdk.model.motion.MotionRefusal
import me.meeshy.sdk.model.motion.MotionReportAckWire
import me.meeshy.sdk.model.motion.MotionReportBody
import me.meeshy.sdk.model.motion.MotionReportPolicy
import me.meeshy.sdk.model.motion.MotionSendOutcome
import me.meeshy.sdk.model.motion.MotionSent
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MotionApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository

/** Rapporte mon mode au changement confirmé, et le rappelle avant l'expiration ; la passerelle seule décide qui le voit. */
interface MotionReporting {
    /** Rend `true` si un rapport est parti et que la passerelle l'a pris. */
    suspend fun report(reading: MotionReading?): Boolean

    /** Quand le prochain rappel est dû (le mode tenu repart), ou `null` sans rapport tenu. */
    fun nextReminderAt(): Long?
}

/** Les branchements du rapporteur — isolés pour que les tests les pilotent à la main. */
internal class MotionReporterPorts(
    val send: suspend (MotionReportBody) -> NetworkResult<MotionReportAckWire>,
    val signedIn: () -> Boolean,
    val sharingEnabled: () -> Boolean?,
    val now: () -> Long,
)

/**
 * MES RAPPORTS DE MODE (#18742) : la décision est PURE ([MotionReportPolicy]) ; ce rapporteur tient le dernier rapport et
 * l'envoie. Un refus que la passerelle ne prendra jamais (`MOTION_REPORT_TOO_OLD` / `_IN_FUTURE`) est lâché ; un
 * `MOTION_BUSY` ou une panne réseau se retentent au prochain déclencheur. Partage coupé : rien ne part, et le dernier
 * rapport est oublié, pour que rouvrir le partage rapporte le mode courant.
 */
@Singleton
class MotionReporter internal constructor(
    private val ports: MotionReporterPorts,
) : MotionReporting, PerAccountCache {

    @Inject
    constructor(api: MotionApi, sessionRepository: SessionRepository, settings: MotionSettingsGateway) : this(
        MotionReporterPorts(
            send = { body -> apiCall { api.report(body) } },
            signedIn = { sessionRepository.currentUserId != null },
            sharingEnabled = { settings.sharingEnabled.value },
            now = System::currentTimeMillis,
        ),
    )

    private val mutex = Mutex()

    @Volatile
    private var lastSent: MotionSent? = null

    override suspend fun report(reading: MotionReading?): Boolean = mutex.withLock {
        if (!MotionReportPolicy.mayReport(ports.signedIn(), ports.sharingEnabled())) {
            lastSent = null
            return@withLock false
        }
        val now = ports.now()
        val decision = MotionReportPolicy.next(reading, lastSent, now) ?: return@withLock false
        val outcome = when (val result = ports.send(decision.body())) {
            is NetworkResult.Success -> MotionSendOutcome.ACCEPTED
            is NetworkResult.Failure ->
                if (MotionRefusal.of(result.error.code)?.dropsReport == true) MotionSendOutcome.DROPPED else MotionSendOutcome.RETRY
        }
        lastSent = MotionReportPolicy.afterSend(lastSent, decision, outcome, now)
        outcome == MotionSendOutcome.ACCEPTED
    }

    override fun nextReminderAt(): Long? = MotionReportPolicy.nextReminderAt(lastSent)

    override suspend fun clear() {
        mutex.withLock { lastSent = null }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MotionReporterModule {
    @Binds
    fun bindReporting(reporter: MotionReporter): MotionReporting

    @Binds
    @IntoSet
    fun bindAccountCache(reporter: MotionReporter): PerAccountCache
}
