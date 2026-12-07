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
import me.meeshy.sdk.model.relation.ListeningEvent
import me.meeshy.sdk.model.relation.NowPlayingClearedWire
import me.meeshy.sdk.model.relation.NowPlayingWire
import me.meeshy.sdk.model.relation.served
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS de l'écoute partagée (#13934, #16686), sur la room `user:<lecteur>` :
 * `now-playing:changed` (l'écoute d'un lien, déjà tronquée au niveau du lecteur, qui remplace la précédente) et
 * `now-playing:cleared`. Une charge hors contrat n'atteint jamais [events]. Le lecteur Android n'émet rien.
 *
 * Patron de [BloodDistanceSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class NowPlayingSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<ListeningEvent>()

    /** Les écoutes de mes liens, dans l'ordre du fil. */
    val events: SharedFlow<ListeningEvent> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.NOW_PLAYING_CHANGED, json, NowPlayingWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.NOW_PLAYING_CHANGED, ListeningEvent.Changed(it)) }
        },
        SocketInboundRoute.decoding(SocketEventNames.NOW_PLAYING_CLEARED, json, NowPlayingClearedWire.serializer()) { wire ->
            wire.served()?.let { publish(SocketEventNames.NOW_PLAYING_CLEARED, it) }
        },
    )

    private fun publish(event: String, value: ListeningEvent) {
        SocketInboundRoute.run { _events.emitOrLog(event, value) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface NowPlayingSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: NowPlayingSocketEventsManager): RealtimeBinding
}
