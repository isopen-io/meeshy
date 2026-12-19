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
import me.meeshy.sdk.model.blooddistance.BloodDistanceClearedWire
import me.meeshy.sdk.model.blooddistance.BloodDistanceEvent
import me.meeshy.sdk.model.blooddistance.BloodDistanceUpdatedWire
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS de la distance d'un Sang (#18752), sur la room `user:<lecteur>` : `blood-distance:updated`
 * (la distance arrondie, qui remplace la précédente ; un palier inconnu la RETIRE) et `blood-distance:cleared`. Une charge
 * hors contrat n'atteint jamais [events]. Aucun événement montant : la passerelle la calcule.
 *
 * Patron de [MotionSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class BloodDistanceSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<BloodDistanceEvent>()

    /** Les distances aux Sangs dont la position m'est ouverte, dans l'ordre du fil. */
    val events: SharedFlow<BloodDistanceEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.BLOOD_DISTANCE_UPDATED, json, BloodDistanceUpdatedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.BLOOD_DISTANCE_UPDATED, it) }
        },
        SocketInboundRoute.decoding(SocketEventNames.BLOOD_DISTANCE_CLEARED, json, BloodDistanceClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.BLOOD_DISTANCE_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: BloodDistanceEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface BloodDistanceSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: BloodDistanceSocketEventsManager): RealtimeBinding
}
