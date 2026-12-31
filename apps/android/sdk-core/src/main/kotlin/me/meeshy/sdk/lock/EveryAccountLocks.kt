package me.meeshy.sdk.lock

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.lock.PinAttemptOutcome

/**
 * Les codes de TOUS les comptes de l'appareil, en lecture seule : ce que lisent personne de connecté, un invité, et un push
 * qui ne dit pas à quel compte il va (#20764). Un chat qu'un seul compte a verrouillé reste fermé ; aucun code ne se pose,
 * ne s'essaie ni ne se retire sans savoir chez qui.
 */
internal class EveryAccountLocks(
    private val spaces: () -> Sequence<ConversationLockStore>,
    private val isUnreadable: () -> Boolean,
    private val kernelServed: StateFlow<Boolean>,
    private val acknowledgeForNobody: () -> Boolean,
) : ConversationLockStore {

    override val lockedConversationIds: Set<String>
        get() = spaces().flatMapTo(mutableSetOf()) { it.lockedConversationIds }

    override val lockedConversationIdsFlow: StateFlow<Set<String>> get() = MutableStateFlow(lockedConversationIds)

    override val masterPinConfigured: StateFlow<Boolean> get() = MutableStateFlow(hasMasterPin())

    override val lockCount: StateFlow<Int> get() = MutableStateFlow(lockedConversationIds.size)

    override val asksProtectedCode: StateFlow<Boolean> get() = MutableStateFlow(spaces().any { it.asksProtectedCode.value })

    override val shelter: ConversationShelter get() = union { shelter }

    override val shelterFlow: Flow<ConversationShelter> get() = kernelServed.map { shelter }

    override fun shelterFor(conversationIds: Collection<String>): ConversationShelter = union { shelterFor(conversationIds) }

    /** Rangé par un seul compte, un chat ne se nomme pas. */
    private fun union(read: ConversationLockStore.() -> ConversationShelter): ConversationShelter {
        val shelters = spaces().map(read).toList()
        val kept = shelters.flatMapTo(mutableSetOf()) { it.kernelIds }
        return ConversationShelter(protectedIds = shelters.flatMapTo(mutableSetOf()) { it.protectedIds } - kept, kernelIds = kept)
    }

    override fun hasMasterPin(): Boolean = spaces().any { it.hasMasterPin() }

    override fun isLocked(conversationId: String): Boolean = spaces().any { it.isLocked(conversationId) }

    override fun isLockedOrUnknown(conversationId: String): Boolean =
        isUnreadable() || spaces().any { it.isLockedOrUnknown(conversationId) }

    override fun guardsProtectedCode(): Boolean = true

    override fun acknowledgeLostLocks(): Boolean = acknowledgeForNobody()

    override fun attemptMasterPin(pin: String): PinAttemptOutcome = PinAttemptOutcome.Rejected()
    override fun attemptLock(conversationId: String, pin: String): PinAttemptOutcome = PinAttemptOutcome.Rejected()
    override fun isProtectedCode(text: String): Boolean = false

    override fun setMasterPin(pin: String): Boolean = false
    override fun setLock(conversationId: String, pin: String): Boolean = false
    override fun setProtectedCode(code: String): Boolean = false
    override fun moveToKernel(conversationId: String): Boolean = false

    override fun removeMasterPin() = Unit
    override fun forceRemoveMasterPin() = Unit
    override fun removeProtectedCode() = Unit
    override fun removeLock(conversationId: String) = Unit
    override fun removeAllLocks() = Unit
    override fun removeLocksOutsideKernel() = Unit
    override fun removeFromKernel(conversationId: String) = Unit
    override fun releaseKernelConversations() = Unit
}
