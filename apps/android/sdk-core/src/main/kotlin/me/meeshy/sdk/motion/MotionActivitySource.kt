package me.meeshy.sdk.motion

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.sdk.model.motion.MotionReading

/**
 * LA LECTURE DU MODE SUR L'APPAREIL (#18742), et elle seule. Sur Android, c'est l'API de transitions d'Activity
 * Recognition (Play Services : `ActivityRecognition.getClient(context).requestActivityTransitionUpdates`, permission
 * `ACTIVITY_RECOGNITION` dès l'API 29), traduite par `ActivityRecognitionMapping`.
 *
 * La dépendance `com.google.android.gms:play-services-location` n'est PAS au catalogue de versions : la lecture reste donc
 * derrière cette interface, liée par défaut à [UnavailableMotionActivitySource] — rien ne se lit, rien ne part, aucune
 * permission ne se demande. Brancher la vraie source est un lot à part (catalogue + liaison Hilt + `PendingIntent`) ; sans
 * Play Services sur l'appareil, la vraie source dira elle aussi [available] faux.
 */
interface MotionActivitySource {
    /** L'appareil sait-il lire le mode (Play Services présents, source branchée) ? */
    val available: Boolean

    /** Les changements CONFIRMÉS, dans l'ordre. */
    val readings: Flow<MotionReading>

    /** Le dernier mode confirmé, s'il est connu. */
    fun current(): MotionReading?

    /** Commencer à écouter (partage allumé, autorisation donnée) ; idempotent. */
    fun start()

    /** Cesser d'écouter (partage coupé, déconnexion) ; idempotent. */
    fun stop()
}

/** Aucune lecture : la source par défaut tant que Play Services n'est pas branché. */
@Singleton
class UnavailableMotionActivitySource @Inject constructor() : MotionActivitySource {
    override val available: Boolean get() = false
    override val readings: Flow<MotionReading> get() = emptyFlow()

    override fun current(): MotionReading? = null

    override fun start() = Unit

    override fun stop() = Unit
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MotionActivitySourceModule {
    @Binds
    fun bindSource(source: UnavailableMotionActivitySource): MotionActivitySource
}
