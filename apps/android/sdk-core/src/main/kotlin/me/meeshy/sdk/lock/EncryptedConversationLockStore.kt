package me.meeshy.sdk.lock

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.lock.ProtectedChatsCode
import me.meeshy.sdk.model.lock.ProtectedChatsCredential
import me.meeshy.sdk.model.security.SecureRead
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.model.security.VaultCondition

/**
 * [ConversationLockStore] on the device [SecureStore] (the Keystore-backed
 * `meeshy_conversation_locks` file in production, an `InMemorySecureStore` in
 * tests). [lockedConversationIds] is derived from which lock keys exist rather
 * than kept as a separate persisted list, so it can never drift from the hashes
 * that actually gate a conversation. Keys are the historical bare ones
 * (`master_pin`, `lock_<id>`), so an update keeps every PIN valid.
 *
 * Les chats rangés dans le Kernel suivent la même règle (`kernel_<id>`) : la clé dit le rangement, sa valeur quel compte
 * l'a fait. Une valeur sans compte (rangée avant que le compte ne se retienne, ou abîmée) est à qui la lit. Un coffre qui
 * cesse de s'énumérer garde la dernière liste connue au lieu de rendre tous les chats.
 *
 * The flows are seeded lazily: nothing opens the Keystore at construction.
 */
class EncryptedConversationLockStore(
    private val store: SecureStore,
    private val kernelServed: StateFlow<Boolean> = MutableStateFlow(false),
    private val account: OpenAccount = InMemoryOpenAccount(),
) : ConversationLockStore {

    private val writes = Any()

    override val lockedConversationIds: Set<String>
        get() = listed(LOCK_KEY_PREFIX) ?: _lockedConversationIdsFlow.value

    /** Le coffre s'est énuméré une fois : toute écriture passant ici, la dernière liste fait foi. */
    @Volatile
    private var isKnown = false

    private val _lockedConversationIdsFlow: MutableStateFlow<Set<String>> by lazy {
        MutableStateFlow(listed(LOCK_KEY_PREFIX).also { isKnown = it != null }.orEmpty())
    }
    override val lockedConversationIdsFlow: StateFlow<Set<String>>
        get() = _lockedConversationIdsFlow.asStateFlow()

    /** Chat rangé, et les comptes de l'appareil qui le rangent ; vide : il est à qui le lit. */
    private val keptInKernel: MutableStateFlow<Map<String, Set<String>>> by lazy { MutableStateFlow(keptNow().orEmpty()) }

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
        get() {
            val kept = keptInKernel.value
            return shelterOf(_lockedConversationIdsFlow.value, kept, kernelServed.value, if (kept.isEmpty()) null else account.id)
        }

    override val shelterFlow: Flow<ConversationShelter>
        get() = combine(_lockedConversationIdsFlow, keptInKernel, kernelServed, account.ids, ::shelterOf).distinctUntilChanged()

    /** Personne de connecté ([reader] `null`) : tout chat rangé le reste, donc ne se nomme pas. */
    private fun shelterOf(locked: Set<String>, kept: Map<String, Set<String>>, served: Boolean, reader: String?): ConversationShelter =
        ConversationShelter.of(
            locked = locked,
            keptInKernel = kept.keys,
            hasKernel = served,
            keptByOthers = if (reader == null) emptySet() else kept.filterValues { it.isNotEmpty() && reader !in it }.keys,
        )

    override fun shelterFor(conversationIds: Collection<String>): ConversationShelter {
        val listed = shelter
        if (isKnown) return listed
        if (!relist() && isOpen()) learn(conversationIds)
        return shelter
    }

    /** Un coffre qui ne s'ouvrait pas s'ouvre pendant le même lancement : sa liste refait foi, et tout ce qui la suit l'apprend. */
    private fun relist(): Boolean = synchronized(writes) {
        val locked = listed(LOCK_KEY_PREFIX) ?: return false
        keptInKernel.value = keptNow().orEmpty()
        _lockedConversationIdsFlow.value = locked
        _lockCount.value = locked.size
        _masterPinConfigured.value = hasMasterPin()
        _asksProtectedCode.value = readsProtectedCode()
        isKnown = true
        true
    }

    /** Ce qui se lit entrée par entrée rejoint la liste connue : « Déverrouiller tout » doit pouvoir le retirer. */
    private fun learn(conversationIds: Collection<String>) = synchronized(writes) {
        fun posed(prefix: String) = conversationIds.filterTo(mutableSetOf()) { store.read(prefix + it) != SecureRead.Absent }
        _lockedConversationIdsFlow.value += posed(LOCK_KEY_PREFIX)
        _lockCount.value = _lockedConversationIdsFlow.value.size
        keptInKernel.value += posed(KERNEL_KEY_PREFIX).associateWith(::keepersOf)
    }

    private fun keptNow(): Map<String, Set<String>>? = listed(KERNEL_KEY_PREFIX)?.associateWith(::keepersOf)

    private fun keepersOf(conversationId: String): Set<String> =
        store.get(kernelKey(conversationId)).orEmpty().split(KEEPER_SEPARATOR)
            .filterTo(mutableSetOf()) { it.isNotBlank() && it != KEPT_BY_NO_ONE }

    /** Un coffre perdu en entier ne ferme aucun chat (#19088) ; une entrée abîmée ne rend pas les autres. */
    private fun isOpen(): Boolean = store.read(LOCK_KEY_PREFIX) != SecureRead.Unreadable

    private fun listed(prefix: String): Set<String>? = store.readableKeys()
        ?.filter { it.startsWith(prefix) }
        ?.mapTo(mutableSetOf()) { it.removePrefix(prefix) }

    /** [locked] et [kept] : ce que [change] fait à la dernière liste connue, quand le coffre ne s'énumère plus. */
    private fun writing(
        locked: (Set<String>) -> Set<String> = { it },
        kept: (Map<String, Set<String>>) -> Map<String, Set<String>> = { it },
        change: () -> Unit,
    ) = synchronized(writes) {
        val before = _lockedConversationIdsFlow.value
        val keptBefore = keptInKernel.value
        change()
        _lockedConversationIdsFlow.value = listed(LOCK_KEY_PREFIX)?.also { isKnown = true } ?: locked(before)
        _lockCount.value = _lockedConversationIdsFlow.value.size
        keptInKernel.value = keptNow() ?: kept(keptBefore)
    }

    override fun hasMasterPin(): Boolean = store.get(MASTER_PIN_KEY) != null

    override fun setMasterPin(pin: String) {
        store.put(MASTER_PIN_KEY, PinHasher.hash(pin))
        _masterPinConfigured.value = hasMasterPin()
    }

    override fun verifyMasterPin(pin: String): Boolean =
        store.get(MASTER_PIN_KEY) == PinHasher.hash(pin)

    override fun removeMasterPin() {
        if (listed(LOCK_KEY_PREFIX)?.isEmpty() == true) forceRemoveMasterPin()
    }

    override fun forceRemoveMasterPin() {
        store.remove(MASTER_PIN_KEY)
        _masterPinConfigured.value = hasMasterPin()
        removeProtectedCode()
    }

    override fun isLocked(conversationId: String): Boolean {
        if (!isKnown) relist()
        return store.get(lockKey(conversationId)) != null || (isLockedOrUnknown(conversationId) && isOpen())
    }

    override fun isLockedOrUnknown(conversationId: String): Boolean = store.read(lockKey(conversationId)) != SecureRead.Absent

    override fun acknowledgeLostLocks(): Boolean {
        val condition = store.condition()
        if (condition == VaultCondition.READABLE || condition == VaultCondition.SHUT) return false
        store.acknowledgeRecovery(null)
        relist()
        return condition == VaultCondition.LOST
    }

    /** Un coffre qui ne s'ouvre pas s'efface en entier : ses codes ne reviennent pas au lancement suivant, sous un autre compte. */
    override fun resetForLogout() {
        removeAllLocks()
        forceRemoveMasterPin()
        store.clearAll()
        store.acknowledgeRecovery(null)
        _masterPinConfigured.value = false
        _asksProtectedCode.value = false
    }

    override fun setLock(conversationId: String, pin: String) = writing(locked = { it + conversationId }) {
        store.put(lockKey(conversationId), PinHasher.hash(pin))
    }

    override fun verifyLock(conversationId: String, pin: String): Boolean =
        store.get(lockKey(conversationId)) == PinHasher.hash(pin)

    override fun removeLock(conversationId: String) = writing({ it - conversationId }, { it - conversationId }) {
        store.remove(kernelKey(conversationId))
        store.remove(lockKey(conversationId))
    }

    override fun removeAllLocks() = writing({ emptySet() }, { emptyMap() }) {
        everyKept().forEach { store.remove(kernelKey(it)) }
        lockedConversationIds.forEach { store.remove(lockKey(it)) }
    }

    override fun removeLocksOutsideKernel() {
        val outside = shelter.liftableIds
        writing({ it - outside }, { it - outside }) {
            outside.forEach {
                store.remove(kernelKey(it))
                store.remove(lockKey(it))
            }
        }
    }

    override fun moveToKernel(conversationId: String): Boolean {
        if (!kernelServed.value || !isLocked(conversationId)) return false
        val keepers = keepersOf(conversationId) + setOfNotNull(account.id)
        var kept = false
        writing(kept = { if (kept) it + (conversationId to keepers) else it }) { kept = keep(conversationId, keepers) }
        return kept
    }

    override fun removeFromKernel(conversationId: String) = leaveKernel(setOf(conversationId))

    override fun releaseKernelConversations() = leaveKernel(everyKept())

    /** Un compte ne sort du Kernel que ses propres chats, et ceux qui ne sont à personne. */
    private fun leaveKernel(conversationIds: Set<String>) {
        val reader = account.id
        val remaining = conversationIds.associateWith(::keepersOf)
            .filterValues { it.isEmpty() || it.contains(reader) }
            .mapValues { (_, keepers) -> keepers - setOfNotNull(reader) }
        writing(kept = { it - remaining.keys + remaining.filterValues(Set<String>::isNotEmpty) }) {
            remaining.forEach { (id, keepers) -> if (keepers.isEmpty()) store.remove(kernelKey(id)) else keep(id, keepers) }
        }
    }

    private fun keep(conversationId: String, keepers: Set<String>): Boolean =
        store.put(kernelKey(conversationId), keepers.joinToString(KEEPER_SEPARATOR).ifEmpty { KEPT_BY_NO_ONE })

    private fun everyKept(): Set<String> = keptInKernel.value.keys + listed(KERNEL_KEY_PREFIX).orEmpty()

    private fun readsProtectedCode(): Boolean = store.read(PROTECTED_CODE_KEY) != SecureRead.Absent

    override fun guardsProtectedCode(): Boolean =
        readsProtectedCode() && store.read(MASTER_PIN_KEY) != SecureRead.Absent

    override fun setProtectedCode(code: String): Boolean {
        val credential = ProtectedChatsCode.credentialFor(code) ?: return false
        val kept = store.put(PROTECTED_CODE_KEY, credential.encoded)
        _asksProtectedCode.value = readsProtectedCode()
        return kept
    }

    override fun removeProtectedCode() {
        store.remove(PROTECTED_CODE_KEY)
        _asksProtectedCode.value = readsProtectedCode()
    }

    override fun isProtectedCode(text: String): Boolean {
        if (!ProtectedChatsCode.isLongEnough(text)) return false
        val credential = store.get(PROTECTED_CODE_KEY)?.let(ProtectedChatsCredential::decode) ?: return false
        return ProtectedChatsCode.matches(text, credential)
    }

    private fun lockKey(conversationId: String) = "$LOCK_KEY_PREFIX$conversationId"

    private fun kernelKey(conversationId: String) = "$KERNEL_KEY_PREFIX$conversationId"

    private companion object {
        private const val MASTER_PIN_KEY = "master_pin"
        private const val LOCK_KEY_PREFIX = "lock_"
        private const val KERNEL_KEY_PREFIX = "kernel_"
        private const val PROTECTED_CODE_KEY = "protected_code"
        private const val KEPT_BY_NO_ONE = "1"
        private const val KEEPER_SEPARATOR = ","
    }
}
