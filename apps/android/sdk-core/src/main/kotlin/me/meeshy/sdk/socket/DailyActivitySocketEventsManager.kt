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
import me.meeshy.sdk.model.dailyactivity.DailyActivityClearedWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityEvent
import me.meeshy.sdk.model.dailyactivity.DailyActivityUpdatedWire
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS de mes pas du jour (#18750), sur la room `user:<Sang>` : `activity:updated` (l'état
 * remplace le précédent) et `activity:cleared` (l'état disparaît). Une charge sans personne nommée n'atteint jamais
 * [events] ; un état illisible y arrive en effacement. Aucun événement montant : l'appareil rapporte par
 * `POST /me/device/activity`.
 *
 * Patron de [UnwellSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class DailyActivitySocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<DailyActivityEvent>()

    val events: SharedFlow<DailyActivityEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.ACTIVITY_UPDATED, json, DailyActivityUpdatedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.ACTIVITY_UPDATED, it) }
        },
        SocketInboundRoute.decoding(SocketEventNames.ACTIVITY_CLEARED, json, DailyActivityClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.ACTIVITY_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: DailyActivityEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface DailyActivitySocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: DailyActivitySocketEventsManager): RealtimeBinding
}
