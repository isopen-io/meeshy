package me.meeshy.sdk.game

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.flow
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.game.GroupChallengeProgressedEvent
import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.socket.RealtimeBinding
import me.meeshy.sdk.socket.SocketEventRouter
import me.meeshy.sdk.socket.SocketInboundRoute
import me.meeshy.sdk.socket.SocketInboundRoute.Companion.emitOrLog
import me.meeshy.sdk.socket.SocketManager
import me.meeshy.sdk.socket.exposed
import timber.log.Timber

/** Ce qui fait relire la semaine d'un défi de groupe sans rouvrir la fiche. */
interface GroupChallengeLiveProviding {
    /** Les conversations dont le défi de la semaine vient d'avancer, dans l'ordre d'arrivée. */
    val progressed: Flow<String>

    /** Chaque reconnexion de la socket : une avancée annoncée pendant la coupure est perdue, elle se relit. */
    val reconnected: Flow<Unit>
}

/**
 * `group-challenge:progressed` (#21222, Android #21257, iso du web `game-state-live.ts`) : un membre a fait avancer le
 * défi de groupe de la semaine. La charge ne porte que la conversation ; rien ne se relit ici : la fiche ouverte de
 * cette conversation relit sa semaine (`ConversationGroupChallengeViewModel`), qui sert MA part.
 * Une passerelle d'avant #21222 n'émet rien, et la fiche se relit à l'ouverture comme avant.
 */
@Singleton
class GroupChallengeLiveBinding @Inject constructor(
    private val router: SocketEventRouter,
    private val json: Json,
    private val socket: SocketManager,
) : RealtimeBinding, GroupChallengeLiveProviding {

    private val subject = SocketInboundRoute.subject<String>()
    private val installed = AtomicBoolean(false)

    override val progressed: SharedFlow<String> = subject.exposed()

    override val reconnected: Flow<Unit> = flow {
        var seen = socket.isConnected
        socket.connected.collect {
            if (seen) emit(Unit)
            seen = true
        }
    }

    override fun attach() {
        if (!installed.compareAndSet(false, true)) return
        router.install(
            listOf(
                SocketInboundRoute.decoding(
                    SocketEventNames.GROUP_CHALLENGE_PROGRESSED,
                    json,
                    GroupChallengeProgressedEvent.serializer(),
                ) { event ->
                    val conversationId = event.target
                    if (conversationId == null) {
                        Timber.w("Socket route [%s] : charge écartée", SocketEventNames.GROUP_CHALLENGE_PROGRESSED)
                    } else {
                        subject.emitOrLog(SocketEventNames.GROUP_CHALLENGE_PROGRESSED, conversationId)
                    }
                },
            ),
        )
    }

    /** La déconnexion OUBLIE le registre du transport : la session suivante réinstalle la route. */
    override fun detach() {
        installed.set(false)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class GroupChallengeLiveModule {
    @Binds
    @IntoSet
    abstract fun bindRealtime(binding: GroupChallengeLiveBinding): RealtimeBinding

    @Binds
    abstract fun bindLive(binding: GroupChallengeLiveBinding): GroupChallengeLiveProviding
}
