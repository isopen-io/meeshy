package me.meeshy.sdk.lock

import timber.log.Timber

/**
 * Le verrou PIN scelle-t-il le CONTENU de [conversationId] venu d'un push (bannière, pré-enregistrement,
 * préchargement) ? Miroir de `NSEConversationLock.sealsContent` (iOS) : un verrou illisible scelle — mieux vaut une
 * bannière muette et un message non écrit qu'un secret en clair — qu'il lève ou que le coffre réponde « illisible »
 * ([ConversationLockStore.isLockedOrUnknown], #19088). L'UNIQUE lecture fail-closed du verrou.
 */
fun ConversationLockStore.sealsContentOf(conversationId: String): Boolean = try {
    isLockedOrUnknown(conversationId)
} catch (failure: Exception) {
    Timber.w(failure, "Conversation lock unreadable, content sealed")
    true
}

/** Ce que l'appareil sait du verrou d'une conversation : [UNKNOWN] tant que le coffre ne se lit pas. */
enum class ConversationSeal { OPEN, LOCKED, UNKNOWN }

/** Pour une liste qui traverse les conversations : elle écarte ce qui est verrouillé, et ne conclut rien tant qu'elle ne sait pas. */
fun ConversationLockStore.sealOf(conversationId: String): ConversationSeal = when {
    !sealsContentOf(conversationId) -> ConversationSeal.OPEN
    runCatching { isLocked(conversationId) }.getOrDefault(false) -> ConversationSeal.LOCKED
    else -> ConversationSeal.UNKNOWN
}
