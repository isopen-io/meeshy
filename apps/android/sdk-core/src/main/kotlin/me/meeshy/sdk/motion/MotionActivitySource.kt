package me.meeshy.sdk.motion

import kotlinx.coroutines.flow.Flow
import me.meeshy.sdk.model.motion.MotionReading

/**
 * LA LECTURE DU MODE SUR L'APPAREIL (#18742), et elle seule. Sur Android, c'est l'API de transitions d'Activity
 * Recognition (Play Services, permission `ACTIVITY_RECOGNITION` dès l'API 29), traduite par `ActivityTransitionReadings`
 * et liée dans l'app (`ActivityTransitionMotionSource`, #21147). Sans Play Services, [available] est faux : rien ne se lit,
 * rien ne part, aucune autorisation ne se demande.
 */
interface MotionActivitySource {
    /** L'appareil sait-il lire le mode (Play Services présents) ? */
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
