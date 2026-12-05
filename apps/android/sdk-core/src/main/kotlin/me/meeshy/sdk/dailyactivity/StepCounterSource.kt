package me.meeshy.sdk.dailyactivity

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import androidx.core.content.ContextCompat
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.sdk.model.dailyactivity.DailyStepsPermissionRule

/**
 * LA LECTURE DU PODOMÈTRE SUR L'APPAREIL (#18750), et elle seule : `Sensor.TYPE_STEP_COUNTER`, le cumul depuis le
 * démarrage du téléphone. Sans capteur, [available] est faux et rien ne part. La permission `ACTIVITY_RECOGNITION`
 * (Android 10+, API 29) est déclarée au manifeste de l'app ; elle ne se demande qu'à l'activation de l'accord.
 * Aucune distance : le capteur n'en donne pas, et rien ne l'estime (une donnée indisponible est absente).
 */
interface StepCounterSource {
    /** L'appareil a-t-il un compteur de pas ? */
    val available: Boolean

    /** `ACTIVITY_RECOGNITION` accordée (toujours vrai avant Android 10). */
    fun permissionGranted(): Boolean

    /** Le cumul courant, ou `null` si le capteur ne répond pas à temps. Une lecture ponctuelle, aucun suivi continu. */
    suspend fun read(): Long?
}

@Singleton
class SensorStepCounterSource @Inject constructor(@ApplicationContext private val context: Context) : StepCounterSource {
    private val manager: SensorManager? = context.getSystemService(SensorManager::class.java)
    private val sensor: Sensor? = manager?.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)

    override val available: Boolean get() = sensor != null

    override fun permissionGranted(): Boolean =
        Build.VERSION.SDK_INT < DailyStepsPermissionRule.MIN_SDK_FOR_PERMISSION ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

    override suspend fun read(): Long? {
        val manager = manager ?: return null
        val sensor = sensor ?: return null
        if (!permissionGranted()) return null
        return withTimeoutOrNull(READ_TIMEOUT_MS) {
            suspendCancellableCoroutine<Long?> { continuation ->
                val listener = object : SensorEventListener {
                    override fun onSensorChanged(event: SensorEvent) {
                        manager.unregisterListener(this)
                        if (continuation.isActive) continuation.resume(event.values.firstOrNull()?.toLong())
                    }

                    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
                }
                continuation.invokeOnCancellation { manager.unregisterListener(listener) }
                if (!manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL)) continuation.resume(null)
            }
        }
    }

    private companion object {
        const val READ_TIMEOUT_MS = 5_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface StepCounterSourceModule {
    @Binds
    fun bindSource(source: SensorStepCounterSource): StepCounterSource
}
