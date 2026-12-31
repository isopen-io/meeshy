package me.meeshy.sdk.lock

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import me.meeshy.sdk.model.lock.ConversationPinCredential
import me.meeshy.sdk.model.lock.ConversationPinThrottle
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.lock.PinAttemptOutcome
import me.meeshy.sdk.model.lock.ProtectedChatsCode
import me.meeshy.sdk.model.lock.ProtectedChatsCredential
import me.meeshy.sdk.model.security.SecureRead
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.model.security.VaultCondition
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.EmptyCoroutineContext

/**
 * L'espace de codes d'UN compte, sur un [SecureStore]. [lockedConversationIds] is derived from which lock keys exist rather
 * than kept as a separate persisted list, so it can never drift from the hashes that actually gate a conversation. Les chats
 * rangés dans le Kernel suivent la même règle : la clé dit le rangement ([LockKeys]).
 *
 * Il ne sait rien des autres comptes (#20764) : le coffre qu'on lui donne ne montre que le sien ([AccountLockVault]). Un
 * coffre qui cesse de s'énumérer garde la dernière liste connue au lieu de rendre tous les chats.
 *
 * The flows are seeded lazily: nothing opens the Keystore at construction.
 */
class EncryptedConversationLockStore(
    private val store: SecureStore,
    private val kernelServed: StateFlow<Boolean> = MutableStateFlow(false),
    override val derivation: CoroutineContext = EmptyCoroutineContext,
    private val iterations: Int = ConversationPinCredential.ITERATIONS,
    private val now: () -> Long = System::currentTimeMillis,
) : ConversationLockStore {

    private val writes = Any()

    /** Deux essais ne se comptent jamais pour un. */
    private val attempts = Any()

    override val lockedConversationIds: Set<String>
        get() = listed(LockKeys.LOCK_PREFIX) ?: _lockedConversationIdsFlow.value

    /** Le coffre s'est énuméré une fois : toute écriture passant ici, la dernière liste fait foi. */
    @Volatile
    private var isKnown = false

    private val _lockedConversationIdsFlow: MutableStateFlow<Set<String>> by lazy {
        MutableStateFlow(listed(LockKeys.LOCK_PREFIX).also { isKnown = it != null }.orEmpty())
    }
    override val lockedConversationIdsFlow: StateFlow<Set<String>>
        get() = _lockedConversationIdsFlow.asStateFlow()

    private val keptInKernel: MutableStateFlow<Set<String>> by lazy {
        MutableStateFlow(listed(LockKeys.KERNEL_PREFIX).orEmpty())
    }

    private val _masterPinConfigured: MutableStateFlow<Boolean> by lazy { MutableStateFlow(hasMasterPin()) }
    override val masterPinConfigured: StateFlow<Boolean>
        get() = _masterPinConfigured.asStateFlow()

    private val _lockCount: MutableStateFlow<Int> by lazy { MutableStateFlow(_lockedConversationIdsFlow.value.size) }
    override val lockCount: StateFlow<Int>
        get() = _lockCount.asStateFlow()

    private val _asksProtectedCode: MutableStateFlow<Boolean> by lazy { MutableStateFlow(readsProtectedCode()) }
    override val asksProtectedCode: StateFlow<Boolean>
        get() = _asksProtectedCode.asStateFlow()

    override val shelter: ConversationShelter
        get() = ConversationShelter.of(_lockedConversationIdsFlow.value, keptInKernel.value, kernelServed.value)

    override val shelterFlow: Flow<ConversationShelter>
        get() = combine(_lockedConversationIdsFlow, keptInKernel, kernelServed, ConversationShelter::of).distinctUntilChanged()

    override fun shelterFor(conversationIds: Collection<String>): ConversationShelter {
        val listed = shelter
        if (isKnown) return listed
        if (!relist() && isOpen()) learn(conversationIds)
        return shelter
    }

    /** Un coffre qui ne s'ouvrait pas s'ouvre pendant le même lancement : sa liste refait foi, et tout ce qui la suit l'apprend. */
    private fun relist(): Boolean = synchronized(writes) {
        val locked = listed(LockKeys.LOCK_PREFIX) ?: return false
        keptInKernel.value = listed(LockKeys.KERNEL_PREFIX).orEmpty()
        _lockedConversationIdsFlow.value = locked
        _lockCount.value = locked.size
        _masterPinConfigured.value = hasMasterPin()
        _asksProtectedCode.value = readsProtectedCode()
        isKnown = true
        true
    }

    /** Ce qui se lit entrée par entrée rejoint la liste connue : « Déverrouiller tout » doit pouvoir le retirer. */
    private fun learn(conversationIds: Collection<String>) = synchronized(writes) {
        _lockedConversationIdsFlow.value += posed(LockKeys.LOCK_PREFIX, conversationIds)
        _lockCount.value = _lockedConversationIdsFlow.value.size
        keptInKernel.value += posed(LockKeys.KERNEL_PREFIX, conversationIds)
    }

    /** Illisible, une entrée est posée. */
    private fun posed(prefix: String, conversationIds: Collection<String>): Set<String> =
        conversationIds.filterTo(mutableSetOf()) { store.read(prefix + it) != SecureRead.Absent }

    /** Un coffre perdu en entier ne ferme aucun chat (#19088) ; une entrée abîmée ne rend pas les autres. */
    private fun isOpen(): Boolean = store.read(LockKeys.LOCK_PREFIX) != SecureRead.Unreadable

    private fun listed(prefix: String): Set<String>? = store.readableKeys()
        ?.filter { it.startsWith(prefix) }
        ?.mapTo(mutableSetOf()) { it.removePrefix(prefix) }

    /** Quand le coffre ne s'énumère plus, la dernière liste connue et [touched] se relisent entrée par entrée. */
    private fun writing(touched: Set<String> = emptySet(), change: () -> Unit) = synchronized(writes) {
        val locked = _lockedConversationIdsFlow.value + touched
        val kept = keptInKernel.value + touched
        change()
        _lockedConversationIdsFlow.value =
            listed(LockKeys.LOCK_PREFIX)?.also { isKnown = true } ?: posed(LockKeys.LOCK_PREFIX, locked)
        _lockCount.value = _lockedConversationIdsFlow.value.size
        keptInKernel.value = listed(LockKeys.KERNEL_PREFIX) ?: posed(LockKeys.KERNEL_PREFIX, kept)
    }

    /** Illisible, il est posé : le croire absent en laisserait choisir un autre sans demander l'ancien. */
    override fun hasMasterPin(): Boolean = store.read(LockKeys.MASTER_PIN) != SecureRead.Absent

    override fun setMasterPin(pin: String): Boolean {
        val credential = ConversationPinCredential.derive(pin, iterations)
        val kept = synchronized(writes) { keepCode(LockKeys.MASTER_PIN, credential) }
        _masterPinConfigured.value = hasMasterPin()
        return kept
    }

    override fun attemptMasterPin(pin: String): PinAttemptOutcome = attempt(pin, LockKeys.MASTER_PIN)

    /**
     * Pendant l'attente, un essai n'est ni examiné ni compté. Un code juste remet le compte à zéro, et se réécrit s'il avait
     * été gardé moins bien : jamais par-dessus un code changé entre-temps, et un coffre qui refuse garde l'ancien.
     */
    private fun attempt(pin: String, key: String): PinAttemptOutcome = synchronized(attempts) {
        val stored = store.get(key)
        val credential = stored?.let(ConversationPinCredential::decode) ?: return PinAttemptOutcome.Rejected()
        val moment = now()
        val recorded = store.get(LockKeys.attempts(key))?.let(ConversationPinThrottle::decode) ?: ConversationPinThrottle()
        val current = recorded.anchored(moment)
        if (current != recorded) store.put(LockKeys.attempts(key), current.encoded)
        val wait = current.retryDelay(moment)
        if (wait > 0) return PinAttemptOutcome.Throttled(wait)
        if (!credential.matches(pin)) {
            val failed = current.recordingFailure(moment)
            store.put(LockKeys.attempts(key), failed.encoded)
            return PinAttemptOutcome.Rejected(failed.retryDelay(moment))
        }
        store.remove(LockKeys.attempts(key))
        if (credential.needsUpgrade(iterations)) {
            val renewed = ConversationPinCredential.derive(pin, iterations)
            synchronized(writes) { if (store.get(key) == stored) keepCode(key, renewed) }
        }
        PinAttemptOutcome.Granted
    }

    /** Un code neuf ne doit rien aux échecs du précédent. */
    private fun keepCode(key: String, credential: ConversationPinCredential): Boolean {
        if (!store.put(key, credential.encoded)) return false
        store.remove(LockKeys.attempts(key))
        return true
    }

    private fun eraseCode(key: String) {
        store.remove(key)
        store.remove(LockKeys.attempts(key))
    }

    override fun removeMasterPin() {
        if (listed(LockKeys.LOCK_PREFIX)?.isEmpty() == true) forceRemoveMasterPin()
    }

    override fun forceRemoveMasterPin() {
        synchronized(writes) { eraseCode(LockKeys.MASTER_PIN) }
        _masterPinConfigured.value = hasMasterPin()
        removeProtectedCode()
    }

    override fun isLocked(conversationId: String): Boolean {
        if (!isKnown) relist()
        return store.get(LockKeys.lock(conversationId)) != null || (isLockedOrUnknown(conversationId) && isOpen())
    }

    override fun isLockedOrUnknown(conversationId: String): Boolean = store.read(LockKeys.lock(conversationId)) != SecureRead.Absent

    override fun acknowledgeLostLocks(): Boolean {
        val condition = store.condition()
        if (condition == VaultCondition.READABLE || condition == VaultCondition.SHUT) return false
        store.acknowledgeRecovery(null)
        relist()
        return condition == VaultCondition.LOST
    }

    override fun setLock(conversationId: String, pin: String): Boolean {
        val credential = ConversationPinCredential.derive(pin, iterations)
        var kept = false
        writing(setOf(conversationId)) { kept = keepCode(LockKeys.lock(conversationId), credential) }
        return kept
    }

    override fun attemptLock(conversationId: String, pin: String): PinAttemptOutcome = attempt(pin, LockKeys.lock(conversationId))

    override fun removeLock(conversationId: String) = unlock { setOf(conversationId) }

    override fun removeAllLocks() = unlock { lockedConversationIds + everyKept() }

    override fun removeLocksOutsideKernel() = unlock { shelter.protectedIds }

    /** Sans verrou, un chat quitte aussi le Kernel. */
    private fun unlock(conversationIds: () -> Set<String>) = writing {
        conversationIds().forEach {
            store.remove(LockKeys.kernel(it))
            eraseCode(LockKeys.lock(it))
        }
    }

    override fun moveToKernel(conversationId: String): Boolean {
        if (!kernelServed.value || !isLocked(conversationId)) return false
        var kept = false
        writing(setOf(conversationId)) { kept = store.put(LockKeys.kernel(conversationId), LockKeys.KEPT) }
        return kept
    }

    override fun removeFromKernel(conversationId: String) = writing { store.remove(LockKeys.kernel(conversationId)) }

    override fun releaseKernelConversations() = writing { everyKept().forEach { store.remove(LockKeys.kernel(it)) } }

    private fun everyKept(): Set<String> = keptInKernel.value + listed(LockKeys.KERNEL_PREFIX).orEmpty()

    private fun readsProtectedCode(): Boolean = store.read(LockKeys.PROTECTED_CODE) != SecureRead.Absent

    override fun guardsProtectedCode(): Boolean =
        readsProtectedCode() && store.read(LockKeys.MASTER_PIN) != SecureRead.Absent

    override fun setProtectedCode(code: String): Boolean {
        val credential = ProtectedChatsCode.credentialFor(code) ?: return false
        val kept = store.put(LockKeys.PROTECTED_CODE, credential.encoded)
        _asksProtectedCode.value = readsProtectedCode()
        return kept
    }

    override fun removeProtectedCode() {
        store.remove(LockKeys.PROTECTED_CODE)
        _asksProtectedCode.value = readsProtectedCode()
    }

    override fun isProtectedCode(text: String): Boolean {
        if (!ProtectedChatsCode.isLongEnough(text)) return false
        val credential = store.get(LockKeys.PROTECTED_CODE)?.let(ProtectedChatsCredential::decode) ?: return false
        return ProtectedChatsCode.matches(text, credential)
    }
}
