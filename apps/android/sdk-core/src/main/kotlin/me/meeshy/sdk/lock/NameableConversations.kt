package me.meeshy.sdk.lock

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.model.ApiConversation

/** Ce qu'un écran autre que la liste peut nommer (#26785) : tout, sauf les chats que le Kernel range. */
fun ConversationLockStore.nameable(conversations: List<ApiConversation>): List<ApiConversation> =
    shelterFor(conversations.map { it.id }).nameable(conversations) { it.id }

/**
 * Ce qui peut paraître hors de l'application (widgets, raccourcis de l'icône) : aucun chat protégé, rangé ou non. Comme pour
 * une notification, un verrou qui ne se lit pas compte comme posé.
 */
fun ConversationLockStore.unprotected(conversations: List<ApiConversation>): List<ApiConversation> =
    conversations.filterNot { isLockedOrUnknown(it.id) }

/** Le Kernel range ce chat : un écran de l'application, hors de lui, ne le nomme pas (#26800). */
fun ConversationLockStore.isInKernel(conversationId: String): Boolean =
    conversationId.isNotBlank() && shelterFor(listOf(conversationId)).isInKernel(conversationId)

/** [isInKernel], pour ce qui se lit sans code hors de l'application : un coffre illisible y compte comme un rangement. */
fun ConversationLockStore.mayBeInKernel(conversationId: String): Boolean = conversationId.isNotBlank() &&
    (isInKernel(conversationId) || (isLockedOrUnknown(conversationId) && !isLocked(conversationId)))

/** Émet aussitôt, puis chaque fois qu'un chat est protégé, rangé ou rendu : ce qui le nommait se redemande. */
val ConversationLockStore.nameChanges: Flow<Unit>
    get() = combine(lockedConversationIdsFlow, shelterFlow) { _, _ -> }

/** [nameable], suivi en direct : un chat rangé pendant que l'écran est ouvert en sort aussitôt. */
fun Flow<List<ApiConversation>>.nameableUnder(locks: ConversationLockStore): Flow<List<ApiConversation>> =
    combine(this, locks.shelterFlow) { conversations, _ -> locks.nameable(conversations) }

@JvmName("cachedNameableUnder")
fun Flow<CacheResult<List<ApiConversation>>>.nameableUnder(
    locks: ConversationLockStore,
): Flow<CacheResult<List<ApiConversation>>> = combine(this, locks.shelterFlow) { read, _ -> read.nameableUnder(locks) }

private fun CacheResult<List<ApiConversation>>.nameableUnder(
    locks: ConversationLockStore,
): CacheResult<List<ApiConversation>> = when (this) {
    is CacheResult.Fresh -> copy(value = locks.nameable(value))
    is CacheResult.Stale -> copy(value = locks.nameable(value))
    is CacheResult.Syncing -> copy(value = value?.let(locks::nameable))
    CacheResult.Empty -> CacheResult.Empty
    is CacheResult.Failed -> copy(value = value?.let(locks::nameable))
}
