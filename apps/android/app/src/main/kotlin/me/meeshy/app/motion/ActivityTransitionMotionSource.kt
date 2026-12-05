package me.meeshy.app.motion

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import me.meeshy.sdk.model.motion.ActivityTransitionReadings
import me.meeshy.sdk.model.motion.ActivityTransitionSample
import me.meeshy.sdk.model.motion.MotionReading
import me.meeshy.sdk.motion.MotionActivitySource

/** Ce que la source demande à Play Services ; isolé pour que les tests le pilotent à la main. */
internal interface ActivityTransitionPort {
    /** Play Services est-il présent et à jour sur l'appareil ? */
    val servicesPresent: Boolean

    /** `ACTIVITY_RECOGNITION` accordée (toujours vrai avant Android 10). */
    fun permissionGranted(): Boolean

    /** Demande les transitions ; [onOutcome] dit si Play Services a pris la demande. */
    fun request(onOutcome: (Boolean) -> Unit)

    /** Retire la demande ; sans demande tenue, ne fait rien. */
    fun remove()
}

/**
 * LA LECTURE DU MODE SUR ANDROID (#21147) : l'API de transitions d'Activity Recognition (Play Services). Une demande ne
 * part qu'avec Play Services ET l'autorisation ; une demande refusée se retente au démarrage suivant. Les transitions
 * arrivent par [MotionTransitionReceiver], qui réveille le processus au besoin : la demande survit à sa mort, jusqu'au
 * redémarrage du téléphone ou à [stop]. Arrêter oublie le mode courant : « coupé = ne lit plus l'activité ».
 */
@Singleton
class ActivityTransitionMotionSource internal constructor(private val port: ActivityTransitionPort) : MotionActivitySource {

    @Inject
    constructor(@ApplicationContext context: Context) : this(PlayServicesActivityTransitionPort(context))

    private val _readings = MutableSharedFlow<MotionReading>(extraBufferCapacity = BUFFER)

    @Volatile
    private var latest: MotionReading? = null

    private var requested = false

    override val available: Boolean get() = port.servicesPresent

    override val readings: Flow<MotionReading> = _readings.asSharedFlow()

    override fun current(): MotionReading? = latest

    @Synchronized
    override fun start() {
        if (requested || !available || !port.permissionGranted()) return
        requested = true
        port.request { accepted -> if (!accepted) settleRefusal() }
    }

    @Synchronized
    override fun stop() {
        latest = null
        if (!available) return
        requested = false
        port.remove()
    }

    /** Une livraison de Play Services ; les lectures partent dans l'ordre, la dernière devient le mode courant. */
    fun deliver(samples: List<ActivityTransitionSample>, nowElapsedNanos: Long, nowMillis: Long) {
        val readings = ActivityTransitionReadings.of(samples, nowElapsedNanos, nowMillis)
        readings.lastOrNull()?.let { latest = it }
        readings.forEach(_readings::tryEmit)
    }

    @Synchronized
    private fun settleRefusal() {
        requested = false
    }

    private companion object {
        const val BUFFER = 16
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MotionActivitySourceModule {
    @Binds
    fun bindSource(source: ActivityTransitionMotionSource): MotionActivitySource
}
