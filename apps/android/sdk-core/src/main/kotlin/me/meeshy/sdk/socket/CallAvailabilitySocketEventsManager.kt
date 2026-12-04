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
import me.meeshy.sdk.model.callavailability.CallAvailabilityClearedWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityEvent
import me.meeshy.sdk.model.callavailability.CallAvailabilityUpdatedWire
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS de « dispo pour un appel » (#18743), sur la room `user:<lecteur>` :
 * `call-availability:updated` (le statut, qui remplace le précédent, et l'annonce qui défile) et
 * `call-availability:cleared` (le statut disparaît). Une charge sans personne nommée n'atteint jamais [events] ; un état
 * illisible y arrive en effacement. Aucun événement montant : la personne pose par `PUT /me/call-availability` et éteint
 * par `DELETE /me/call-availability`.
 *
 * Patron d'[UnwellSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class CallAvailabilitySocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<CallAvailabilityEvent>()

    val events: SharedFlow<CallAvailabilityEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.CALL_AVAILABILITY_UPDATED, json, CallAvailabilityUpdatedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.CALL_AVAILABILITY_UPDATED, it) }
        },
        SocketInboundRoute.decoding(SocketEventNames.CALL_AVAILABILITY_CLEARED, json, CallAvailabilityClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.CALL_AVAILABILITY_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: CallAvailabilityEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface CallAvailabilitySocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: CallAvailabilitySocketEventsManager): RealtimeBinding
}
