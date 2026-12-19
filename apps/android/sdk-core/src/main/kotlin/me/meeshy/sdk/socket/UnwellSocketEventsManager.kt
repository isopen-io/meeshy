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
import me.meeshy.sdk.model.unwell.UnwellClearedWire
import me.meeshy.sdk.model.unwell.UnwellDeclaredWire
import me.meeshy.sdk.model.unwell.UnwellEvent
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS de « je ne me sens pas bien » (#18749), sur la room `user:<Sang>` : `unwell:declared`
 * (l'état, et l'annonce qui défile) et `unwell:cleared` (l'état disparaît). Une charge sans personne nommée n'atteint
 * jamais [events] ; un état illisible y arrive en effacement. Aucun événement montant : la personne déclare par
 * `POST /me/health/unwell` et lève par `DELETE /me/health/unwell`.
 *
 * Patron de [FallSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class UnwellSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<UnwellEvent>()

    val events: SharedFlow<UnwellEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.UNWELL_DECLARED, json, UnwellDeclaredWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.UNWELL_DECLARED, it) }
        },
        SocketInboundRoute.decoding(SocketEventNames.UNWELL_CLEARED, json, UnwellClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.UNWELL_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: UnwellEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface UnwellSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: UnwellSocketEventsManager): RealtimeBinding
}
