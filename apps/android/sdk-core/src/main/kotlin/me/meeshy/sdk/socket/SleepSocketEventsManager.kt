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
import me.meeshy.sdk.model.sleep.SleepClearedWire
import me.meeshy.sdk.model.sleep.SleepEvent
import me.meeshy.sdk.model.sleep.SleepUpdatedWire
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS du sommeil déduit (#18740), sur la room `user:<lecteur>` : `sleep:updated` (l'état, et
 * l'annonce d'un réveil) et `sleep:cleared` (l'état disparaît). Une charge hors contrat n'atteint jamais [events]. Aucun
 * événement montant : l'appareil rapporte par `POST /me/device/sleep`.
 *
 * Patron de [LocalTimeSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class SleepSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<SleepEvent>()

    /** Les états de sommeil des Proches qui me les partagent, dans l'ordre du fil. */
    val events: SharedFlow<SleepEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.SLEEP_UPDATED, json, SleepUpdatedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.SLEEP_UPDATED, it) }
        },
        SocketInboundRoute.decoding(SocketEventNames.SLEEP_CLEARED, json, SleepClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.SLEEP_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: SleepEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SleepSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: SleepSocketEventsManager): RealtimeBinding
}
