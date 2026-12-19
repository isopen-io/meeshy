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
import me.meeshy.sdk.model.localtime.LocalTimeClearedWire
import me.meeshy.sdk.model.localtime.LocalTimeEvent
import me.meeshy.sdk.model.localtime.LocalTimeUpdatedWire
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS de l'heure locale (#18739), sur la room `user:<lecteur>` : `local-time:updated` (le
 * fuseau, et l'annonce d'un changement) et `local-time:cleared` (l'heure disparaît). Une charge hors contrat n'atteint
 * jamais [events]. Aucun événement montant : l'appareil rapporte par `PUT /me/device/time-zone`.
 *
 * Patron de [PhoneCallSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class LocalTimeSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<LocalTimeEvent>()

    /** Les fuseaux des Amis qui me les servent, dans l'ordre du fil. */
    val events: SharedFlow<LocalTimeEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.LOCAL_TIME_UPDATED, json, LocalTimeUpdatedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.LOCAL_TIME_UPDATED, it) }
        },
        SocketInboundRoute.decoding(SocketEventNames.LOCAL_TIME_CLEARED, json, LocalTimeClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.LOCAL_TIME_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: LocalTimeEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface LocalTimeSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: LocalTimeSocketEventsManager): RealtimeBinding
}
