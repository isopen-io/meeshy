package me.meeshy.app.notifications

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.model.ApiNotification

/**
 * Les lignes de la cloche qui ne disent ni qui, ni où, ni quoi (#26800) : celles d'un chat qui porte un code, même un code
 * qui ne se lit pas. Chaque verrou posé ou levé en donne une nouvelle valeur, donc les lignes à l'écran se redemandent.
 */
class NotificationSilence internal constructor(private val isProtected: (conversationId: String) -> Boolean) {
    fun covers(notification: ApiNotification): Boolean =
        notification.context?.conversationId?.takeIf { it.isNotBlank() }?.let(isProtected) ?: false

    internal companion object {
        fun of(locks: ConversationLockStore) = NotificationSilence(locks::isLockedOrUnknown)

        fun changesOf(locks: ConversationLockStore): Flow<NotificationSilence> =
            locks.lockedConversationIdsFlow.map { of(locks) }
    }
}
