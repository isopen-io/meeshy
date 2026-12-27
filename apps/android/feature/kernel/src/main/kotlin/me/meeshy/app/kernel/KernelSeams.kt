package me.meeshy.app.kernel

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.vault.KernelStateEvent
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.location.awaitFreshLocationFix
import me.meeshy.sdk.location.recentKnownLocation
import me.meeshy.sdk.socket.MessageSocketManager

/** `kernel:state` venu d'un appareil de mon compte, lu sans rien savoir du socket. */
interface KernelStateEvents {
    val events: Flow<KernelStateEvent>
}

class SocketKernelStateEvents @Inject constructor(socket: MessageSocketManager) : KernelStateEvents {
    override val events: Flow<KernelStateEvent> = socket.kernelState.map { KernelStateEvent(it.reason, it.origin) }
}

/** Le passage de l'APP en arrière-plan (pas d'un écran) : c'est lui qui ferme le Kernel, comme `scenePhase` sur iOS. */
fun interface KernelForeground {
    /** Rend de quoi cesser d'observer. Appelé sur le fil principal. */
    fun observe(onBackground: () -> Unit, onForeground: () -> Unit): () -> Unit
}

class ProcessKernelForeground @Inject constructor() : KernelForeground {
    override fun observe(onBackground: () -> Unit, onForeground: () -> Unit): () -> Unit {
        val observer = object : DefaultLifecycleObserver {
            override fun onStop(owner: LifecycleOwner) = onBackground()
            override fun onStart(owner: LifecycleOwner) = onForeground()
        }
        val lifecycle = ProcessLifecycleOwner.get().lifecycle
        lifecycle.addObserver(observer)
        return { lifecycle.removeObserver(observer) }
    }
}

/**
 * L'horloge du coffre, la SEULE qui juge une échéance : l'écran compte la pause (N4) sur celle que le coffre relit
 * quand elle expire — deux horloges pourraient se contredire sur le même instant (relecture de la PR #24576).
 */
fun interface KernelClock {
    fun now(): Long

    /** Le temps depuis l'allumage, veille comprise : changer l'heure de l'appareil n'y touche pas (#24595). */
    fun elapsed(): Long = SystemClock.elapsedRealtime()
}

class SystemKernelClock @Inject constructor() : KernelClock {
    override fun now(): Long = System.currentTimeMillis()
}

/** La dernière position connue de l'appareil, pour l'alerte d'un essai de code (#22777) : lue sans attendre ni demander. */
fun interface KernelPositionSource {
    fun lastKnown(): KernelAlertPosition?

    /** Le pavé paraît : un relevé part à côté, pour que l'essai en trouve un récent. Ne demande jamais l'autorisation. */
    suspend fun prepare() {}
}

class DeviceKernelPositionSource @Inject constructor(@ApplicationContext private val context: Context) : KernelPositionSource {
    override fun lastKnown(): KernelAlertPosition? =
        context.recentKnownLocation(MAX_AGE_MILLIS)?.let { KernelAlertPosition(it.latitude, it.longitude, it.accuracy) }

    override suspend fun prepare() {
        if (granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)) context.awaitFreshLocationFix()
    }

    private fun granted(permission: String): Boolean = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private companion object {
        /** Plus vieille, elle ne dit plus où est l'appareil (`KernelAlertPositionSource.freshness` d'iOS). */
        const val MAX_AGE_MILLIS = 300_000L
    }
}

/** Le compte a-t-il un mot de passe, sans lequel rien ne s'efface (#26091) ? `null` : inconnu. */
fun interface KernelAccountPassword {
    suspend fun isSet(): Boolean?
}

class ServedKernelAccountPassword @Inject constructor(private val auth: AuthRepository) : KernelAccountPassword {
    override suspend fun isSet(): Boolean? = auth.hasPassword().getOrNull()
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelSeamsModule {
    @Binds
    fun bindStateEvents(impl: SocketKernelStateEvents): KernelStateEvents

    @Binds
    fun bindForeground(impl: ProcessKernelForeground): KernelForeground

    @Binds
    fun bindPosition(impl: DeviceKernelPositionSource): KernelPositionSource

    @Binds
    fun bindAccountPassword(impl: ServedKernelAccountPassword): KernelAccountPassword

    @Binds
    fun bindClock(impl: SystemKernelClock): KernelClock
}
