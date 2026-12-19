package me.meeshy.sdk.socket

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.motion.MotionClearedWire
import me.meeshy.sdk.model.motion.MotionEvent
import me.meeshy.sdk.model.motion.MotionUpdatedWire
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS du mode de déplacement (#18742), sur la room `user:<lecteur>` : `motion:updated` (l'état,
 * qui remplace le précédent ; un mode inconnu le RETIRE) et `motion:cleared`. Une charge hors contrat n'atteint jamais
 * [events]. Aucun événement montant : l'appareil rapporte par `POST /me/device/motion`.
 *
 * Patron de [SleepSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class MotionSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<MotionEvent>()

    /** Les modes des Sangs qui me les partagent, dans l'ordre du fil. */
    val events: SharedFlow<MotionEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.MOTION_UPDATED, json, MotionUpdatedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.MOTION_UPDATED, it) }
        },
        SocketInboundRoute.decoding(SocketEventNames.MOTION_CLEARED, json, MotionClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.MOTION_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: MotionEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MotionSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: MotionSocketEventsManager): RealtimeBinding
}
