package me.meeshy.sdk.socket

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.socket.SocketAck
import me.meeshy.sdk.model.socket.SocketAckCodes
import me.meeshy.sdk.model.socket.SocketAckPayloadSource
import me.meeshy.sdk.model.socket.SocketAckRefusal
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** Un geste sur un message que la passerelle sait recevoir par la socket, avec le même effet que sa route REST. */
sealed interface MessageGesture {
    val messageId: String

    data class React(override val messageId: String, val emoji: String) : MessageGesture
    data class Unreact(override val messageId: String, val emoji: String) : MessageGesture
    data class Edit(override val messageId: String, val content: String) : MessageGesture
    data class Delete(override val messageId: String) : MessageGesture
}

/** Ce que la socket a dit d'un geste ; l'envoyeur en fait le verdict de sa ligne. */
sealed interface MessageGestureOutcome {
    /** La passerelle a accusé le geste : aucune requête HTTP ne part. */
    data object Applied : MessageGestureOutcome

    /** Un refus dont le code décide seul (chiffrement, limite du jour, débit) : le redemander en HTTP rendrait le même. */
    data class Refused(val refusal: SocketAckRefusal) : MessageGestureOutcome

    /** Rien n'est parti (aucune socket), ou le refus ne dit pas pourquoi : la route REST décide. */
    data object NotDelivered : MessageGestureOutcome

    /** Émis, jamais accusé : il a pu s'appliquer. La route REST le redit, chaque geste étant idempotent. */
    data object Unanswered : MessageGestureOutcome
}

/** L'envoi d'un geste par la socket ; [None] laisse tout à REST. */
fun interface MessageGestureSending {
    suspend fun send(gesture: MessageGesture): MessageGestureOutcome

    companion object {
        val None: MessageGestureSending = MessageGestureSending { MessageGestureOutcome.NotDelivered }
    }
}

/**
 * Réagir, retirer sa réaction, éditer, supprimer : par la socket déjà ouverte, avec accusé. Seuls les codes de [DECISIVE] se
 * lisent ici ; tout autre refus, celui d'une passerelle qui ne met pas encore de code compris, est rejugé par REST, dont le
 * statut dit s'il est définitif.
 */
@Singleton
class MessageGestureSocket internal constructor(
    private val acks: SocketAckEmitter,
    private val timeoutMs: Long,
) : MessageGestureSending {

    @Inject
    constructor(socketManager: SocketManager) : this(SocketAckEmitter(socketManager), ACK_TIMEOUT_MS)

    override suspend fun send(gesture: MessageGesture): MessageGestureOutcome {
        val body = JSONObject().put("messageId", gesture.messageId)
        val event = when (gesture) {
            is MessageGesture.React -> SocketEventNames.REACTION_ADD.also { body.put("emoji", gesture.emoji) }
            is MessageGesture.Unreact -> SocketEventNames.REACTION_REMOVE.also { body.put("emoji", gesture.emoji) }
            is MessageGesture.Edit -> SocketEventNames.MESSAGE_EDIT.also { body.put("content", gesture.content) }
            is MessageGesture.Delete -> SocketEventNames.MESSAGE_DELETE
        }
        return when (val ack = acks.emitWithAck(event, body, timeoutMs, SocketAckPayloadSource.NONE)) {
            is SocketAck.Accepted -> MessageGestureOutcome.Applied
            is SocketAck.Refused ->
                if (ack.refusal.code in DECISIVE) MessageGestureOutcome.Refused(ack.refusal) else MessageGestureOutcome.NotDelivered
            SocketAck.Timeout -> MessageGestureOutcome.Unanswered
        }
    }

    companion object {
        const val ACK_TIMEOUT_MS: Long = 5_000

        const val PLAINTEXT_REFUSED: String = "E2EE_PLAINTEXT_REFUSED"
        const val SIGNAL_CHANNEL_REQUIRED: String = "E2EE_SIGNAL_CHANNEL_REQUIRED"

        private val DECISIVE = setOf(
            PLAINTEXT_REFUSED,
            SIGNAL_CHANNEL_REQUIRED,
            SocketAckCodes.RATE_LIMITED,
            SocketAckCodes.DAILY_REACTION_LIMIT,
        )
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface MessageGestureSocketModule {
    @Binds
    fun messageGestureSending(socket: MessageGestureSocket): MessageGestureSending
}
