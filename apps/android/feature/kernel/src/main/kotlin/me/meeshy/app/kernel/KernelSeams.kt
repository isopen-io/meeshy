package me.meeshy.app.kernel

import android.os.SystemClock
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import me.meeshy.core.kernel.vault.KernelStateEvent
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

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelSeamsModule {
    @Binds
    fun bindStateEvents(impl: SocketKernelStateEvents): KernelStateEvents

    @Binds
    fun bindForeground(impl: ProcessKernelForeground): KernelForeground

    @Binds
    fun bindClock(impl: SystemKernelClock): KernelClock
}
