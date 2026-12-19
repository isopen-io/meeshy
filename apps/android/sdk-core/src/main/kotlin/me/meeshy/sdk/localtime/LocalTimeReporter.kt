package me.meeshy.sdk.localtime

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.model.localtime.LocalTimeAckWire
import me.meeshy.sdk.model.localtime.LocalTimeReportBody
import me.meeshy.sdk.model.localtime.LocalTimeReportPolicy
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.LocalTimeApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository

/** Le fuseau du système, tel que la JVM le lit À L'INSTANT (`ZoneId.systemDefault()` suit `ACTION_TIMEZONE_CHANGED`). */
fun interface DeviceTimeZoneReader {
    fun timeZone(): String?
}

/** Rapporte le fuseau de l'appareil quand il CHANGE ; la passerelle seule décide qui le voit. */
fun interface LocalTimeReporting {
    /** Rend `true` si un rapport est parti et que la passerelle l'a pris. */
    suspend fun report(): Boolean
}

/** Les branchements du rapporteur — isolés pour que les tests les pilotent à la main. */
internal class LocalTimeReporterPorts(
    val reader: DeviceTimeZoneReader,
    val send: suspend (LocalTimeReportBody) -> NetworkResult<LocalTimeAckWire>,
    val signedIn: () -> Boolean,
)

/**
 * MES RAPPORTS DE FUSEAU (#18739) : `PUT /me/device/time-zone { timeZone }` au démarrage authentifié et à chaque
 * changement, seulement quand le fuseau diffère du dernier envoi RÉUSSI ([LocalTimeReportPolicy.shouldReport]). Un
 * envoi refusé n'est pas retenu : le suivant repart. Les rapports passent un par un ([Mutex]) : deux envois ne se
 * croisent jamais. Changement de compte : le dernier envoi est oublié ([clear]).
 */
@Singleton
class LocalTimeReporter internal constructor(
    private val ports: LocalTimeReporterPorts,
) : LocalTimeReporting, PerAccountCache {

    @Inject
    constructor(
        api: LocalTimeApi,
        reader: DeviceTimeZoneReader,
        sessionRepository: SessionRepository,
    ) : this(
        LocalTimeReporterPorts(
            reader = reader,
            send = { body -> apiCall { api.report(body) } },
            signedIn = { sessionRepository.currentUserId != null },
        ),
    )

    private val mutex = Mutex()
    private var lastAccepted: String? = null

    override suspend fun report(): Boolean = mutex.withLock {
        val current = LocalTimeReportPolicy.deviceZone(ports.reader.timeZone())
        if (!LocalTimeReportPolicy.shouldReport(lastAccepted, current, ports.signedIn())) return@withLock false
        val zone = current ?: return@withLock false
        val accepted = ports.send(LocalTimeReportBody(zone)) is NetworkResult.Success
        if (accepted) lastAccepted = zone
        accepted
    }

    override suspend fun clear() {
        mutex.withLock { lastAccepted = null }
    }
}

/** Le lecteur du système : `ZoneId.systemDefault()` relit `TimeZone.getDefault()`, qu'Android tient à jour. */
class SystemDeviceTimeZoneReader @Inject constructor() : DeviceTimeZoneReader {
    override fun timeZone(): String? = runCatching { ZoneId.systemDefault().id }.getOrNull()
}

@Module
@InstallIn(SingletonComponent::class)
internal interface LocalTimeReporterModule {
    @Binds
    fun bindReporting(reporter: LocalTimeReporter): LocalTimeReporting

    @Binds
    fun bindReader(reader: SystemDeviceTimeZoneReader): DeviceTimeZoneReader

    @Binds
    @IntoSet
    fun bindAccountCache(reporter: LocalTimeReporter): PerAccountCache
}
