package me.meeshy.app.conversations

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.presence.ConversationHere
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.presence.ConversationViewers
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.socket.ConversationPeekingBinding
import me.meeshy.sdk.socket.ConversationViewingBinding
import me.meeshy.sdk.theme.otherParticipantUserId
import javax.inject.Inject

/**
 * Les signaux vivants que la liste lit pour CHAQUE ligne sans qu'aucune ligne ne s'abonne :
 * la synchro en attente (outbox), l'écran ouvert du pair (`viewing:*`) et qui épie (`peeking:*`). L'appel en cours n'en est
 * pas : la passerelle le sert sur la ligne elle-même (`activeCall`, [ConversationRowJoinRequest.servedCall]).
 * Un instantané immuable, jamais un flux : la ligne reste une projection.
 */
@Immutable
data class ConversationRowSignals(
    /** Conversations dont une mutation (épingle, muet, archive, section) n'est pas encore livrée. */
    val pendingSync: Set<String> = emptySet(),
    /** Qui a l'écran de quelle conversation ouvert — uniquement ce que la passerelle annonce. */
    val viewers: ConversationViewers = ConversationViewers(),
    /** 👀 Qui épie quelle conversation (`peeking:*`), en direct comme en groupe — jamais le lecteur lui-même. */
    val peekers: ConversationPeekers = ConversationPeekers(),
) {
    fun hasPendingSync(conversationId: String): Boolean = conversationId in pendingSync

    /**
     * Le pair d'une conversation DIRECTE est-il à l'écran de CETTE conversation ? Un groupe n'a
     * pas de pair unique : [ConversationHere.ABSENT]. Aucune présence fabriquée : sans annonce
     * du serveur pour ce pair, personne n'est ici.
     */
    fun peerHere(conversation: ApiConversation, currentUserId: String?): ConversationHere {
        if (conversation.type != "direct") return ConversationHere.ABSENT
        val peerId = conversation.otherParticipantUserId(currentUserId) ?: return ConversationHere.ABSENT
        return viewers.here(peerId, conversation.id)
    }
}

/** Le « ici » servi, dans le vocabulaire de l'avatar (les deux énumérations se miroitent, valeur pour valeur). */
internal fun ConversationHere.toAvatarHere(): me.meeshy.sdk.model.avatar.ConversationHere = when (this) {
    ConversationHere.ABSENT -> me.meeshy.sdk.model.avatar.ConversationHere.ABSENT
    ConversationHere.HERE -> me.meeshy.sdk.model.avatar.ConversationHere.HERE
    ConversationHere.ACTIVE -> me.meeshy.sdk.model.avatar.ConversationHere.ACTIVE
    ConversationHere.FOCUSED -> me.meeshy.sdk.model.avatar.ConversationHere.FOCUSED
}

/** Assemble les [ConversationRowSignals] depuis leurs sources ; construit par Hilt, injecté au ViewModel. */
class ConversationListRowSignals @Inject constructor(
    private val outbox: OutboxRepository,
    private val viewingBinding: ConversationViewingBinding,
    private val peekingBinding: ConversationPeekingBinding,
) {
    fun observe(): Flow<ConversationRowSignals> = combine(
        outbox.observePendingTargets(OutboxKind.UPDATE_CONVERSATION_PREFS),
        viewingBinding.viewers,
        peekingBinding.peekers,
    ) { pending, viewers, peekers ->
        ConversationRowSignals(pendingSync = pending, viewers = viewers, peekers = peekers)
    }
}
