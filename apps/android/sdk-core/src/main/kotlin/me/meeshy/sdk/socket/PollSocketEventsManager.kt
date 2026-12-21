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
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.socket.SocketEventNames

/**
 * Les deux événements DESCENDANTS du sondage dans un message (#12638, #21277), sur la room de la conversation :
 * `poll:voted` (un vote posé, changé ou retiré : les décomptes après le geste) et `poll:closed` (échéance passée ou
 * fermeture par l'auteur : les décomptes définitifs). Ils portent la même charge et ne disent jamais le choix du lecteur.
 * Une charge hors contrat n'atteint jamais [events]. Aucun événement montant : on vote par `PUT …/poll/vote`.
 *
 * Patron de [LocalTimeSocketEventsManager] : ses routes, sur le MÊME [SocketEventRouter], au titre de [RealtimeBinding].
 */
@Singleton
class PollSocketEventsManager @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
) : RealtimeBinding {

    private val installed = AtomicBoolean(false)
    private val _events = SocketInboundRoute.subject<PollResults>()

    /** Les décomptes poussés, dans l'ordre du fil. */
    val events: SharedFlow<PollResults> = _events.exposed()

    override fun attach() {
        if (installed.compareAndSet(false, true)) router.install(routes())
    }

    override fun detach() {
        installed.set(false)
    }

    internal fun routes(): List<SocketInboundRoute> = listOf(
        SocketInboundRoute.decoding(SocketEventNames.POLL_VOTED, json, _events),
        SocketInboundRoute.decoding(SocketEventNames.POLL_CLOSED, json, _events),
    )
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PollSocketEventsModule {
    @Binds
    @IntoSet
    fun bindRealtime(manager: PollSocketEventsManager): RealtimeBinding
}
