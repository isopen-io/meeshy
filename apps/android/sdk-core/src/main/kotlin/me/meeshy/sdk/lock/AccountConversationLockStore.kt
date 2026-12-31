package me.meeshy.sdk.lock

import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.EmptyCoroutineContext
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.lock.ConversationPinCredential
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.lock.PinAttemptOutcome
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.model.security.VaultCondition
import timber.log.Timber

/**
 * Chaque compte a son espace de codes, et ils ne partagent rien (#20764) : ce magasin n'en garde aucun, il désigne celui du
 * compte OUVERT, relu à chaque appel, et tout ce qui se suit en direct change avec lui. Aucune déconnexion n'efface un espace :
 * un compte qui revient retrouve ses codes. Seul un compte supprimé perd le sien ([eraseAccount]).
 *
 * Personne de connecté, ou un invité : la lecture seule de tous les espaces ([EveryAccountLocks]). Un compte NOMMÉ se lit par
 * [forAccount], quel que soit le compte ouvert.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AccountConversationLockStore(
    private val store: SecureStore,
    private val kernelServed: StateFlow<Boolean>,
    private val account: OpenAccount,
    private val known: KnownAccounts,
    heirs: LockHeirsMemory,
    traces: AccountTraces = AccountTraces { emptySet() },
    override val derivation: CoroutineContext = EmptyCoroutineContext,
    private val iterations: Int = ConversationPinCredential.ITERATIONS,
    private val now: () -> Long = System::currentTimeMillis,
) : ConversationLockStore {

    private val shared = SharedLockCodes(store, SharedLockHeirs(heirs, account, known, traces))
    private val spaces = ConcurrentHashMap<String, ConversationLockStore>()
    private val everyone = EveryAccountLocks(::everySpace, ::isUnreadable, kernelServed, ::acknowledgeForNobody)

    private val current: ConversationLockStore get() = forAccount(account.id)

    override fun forAccount(accountId: String?): ConversationLockStore =
        accountId?.takeIf(String::isNotBlank)?.let(::spaceOf) ?: everyone

    private fun spaceOf(accountId: String): ConversationLockStore =
        spaces.getOrPut(accountId) { space(AccountLockVault(store, accountId, shared)) }

    private fun space(vault: SecureStore) = EncryptedConversationLockStore(vault, kernelServed, derivation, iterations, now)

    /**
     * Retient quels comptes hériteront des codes communs d'avant #20764. Avant d'ouvrir une session, toujours : le compte
     * [arriving] n'en est pas, même quand le comptage échoue. Sans effet une fois fait. Une panne ne retient jamais la connexion.
     */
    fun countHeirs(arriving: String) {
        runCatching { shared.countHeirs(arriving) }
            .onFailure { Timber.w(it, "Shared conversation codes: heirs not counted") }
    }

    /**
     * Remet à chaque héritier sa copie des codes communs d'avant #20764. Lent (il écrit) : jamais sur le fil principal. `false` :
     * à refaire plus tard ; d'ici là chaque héritier lit encore les codes communs.
     */
    fun handOverSharedCodes(): Boolean = shared.handOver()

    /** Un compte SUPPRIMÉ ne reviendra pas : ses codes partent, ceux des autres restent. `true` : il n'en reste rien. */
    fun eraseAccount(accountId: String): Boolean {
        shared.handOver()
        shared.writing { store.clearAccount(accountId) }
        spaces.remove(accountId)
        return store.accounts()?.contains(accountId) == false
    }

    /**
     * Des codes communs que personne n'a reçus se lisent nus, et AVANT d'énumérer les comptes : partagé entre les deux, un code
     * se lit deux fois, jamais zéro.
     */
    private fun everySpace(): Sequence<ConversationLockStore> = sequence {
        if (shared.keys()?.isEmpty() != true) yield(space(store))
        yieldAll((everyAccount() + shared.countedHeirs()).map(::spaceOf))
    }

    private fun everyAccount(): Set<String> = known.ids().orEmpty() + store.accounts().orEmpty()

    private fun isUnreadable(): Boolean = store.accounts() == null || when (store.condition()) {
        VaultCondition.READABLE -> false
        VaultCondition.LOST -> everyAccount().isEmpty()
        VaultCondition.SHUT, VaultCondition.DOUBTFUL -> true
    }

    /** Un coffre perdu sur un appareil sans aucun compte n'a personne d'autre à prévenir. */
    private fun acknowledgeForNobody(): Boolean {
        val condition = store.condition()
        if (condition == VaultCondition.READABLE || condition == VaultCondition.SHUT) return false
        if (known.ids()?.isEmpty() != true || everyAccount().isNotEmpty()) return false
        store.acknowledgeRecovery(null)
        return condition == VaultCondition.LOST
    }

    private fun <T> followed(read: ConversationLockStore.() -> StateFlow<T>): StateFlow<T> =
        FollowedState({ current.read().value }, following(read))

    private fun <T> following(read: ConversationLockStore.() -> Flow<T>): Flow<T> =
        account.ids.flatMapLatest { current.read() }.distinctUntilChanged()

    override val lockedConversationIdsFlow: StateFlow<Set<String>> get() = followed { lockedConversationIdsFlow }
    override val masterPinConfigured: StateFlow<Boolean> get() = followed { masterPinConfigured }
    override val asksProtectedCode: StateFlow<Boolean> get() = followed { asksProtectedCode }
    override val lockCount: StateFlow<Int> get() = followed { lockCount }
    override val shelterFlow: Flow<ConversationShelter> get() = following { shelterFlow }

    /** Le compte ouvert et ceux de l'appareil, ouverts ou non ; un compte retiré ne compte plus. Dans le doute, oui. */
    override val holdsCodes: Boolean
        get() {
            val accounts = known.ids()?.takeIf { store.accounts() != null } ?: return true
            return shared.isAwaited() || (accounts + listOfNotNull(account.id)).any { spaceOf(it).holdsCodes }
        }

    /** Seul le compte ouvert pose ou retire un code. */
    override val holdsCodesFlow: Flow<Boolean>
        get() = account.ids.flatMapLatest { current.holdsCodesFlow }.map { holdsCodes }.distinctUntilChanged()

    override val lockedConversationIds: Set<String> get() = current.lockedConversationIds
    override val shelter: ConversationShelter get() = current.shelter
    override fun shelterFor(conversationIds: Collection<String>): ConversationShelter = current.shelterFor(conversationIds)

    override fun hasMasterPin(): Boolean = current.hasMasterPin()
    override fun setMasterPin(pin: String): Boolean = current.setMasterPin(pin)
    override fun attemptMasterPin(pin: String): PinAttemptOutcome = current.attemptMasterPin(pin)
    override fun removeMasterPin() = current.removeMasterPin()
    override fun forceRemoveMasterPin() = current.forceRemoveMasterPin()

    override fun isLocked(conversationId: String): Boolean = current.isLocked(conversationId)
    override fun isLockedOrUnknown(conversationId: String): Boolean = current.isLockedOrUnknown(conversationId)
    override fun acknowledgeLostLocks(): Boolean = current.acknowledgeLostLocks()
    override fun setLock(conversationId: String, pin: String): Boolean = current.setLock(conversationId, pin)
    override fun attemptLock(conversationId: String, pin: String): PinAttemptOutcome = current.attemptLock(conversationId, pin)
    override fun removeLock(conversationId: String) = current.removeLock(conversationId)
    override fun removeAllLocks() = current.removeAllLocks()
    override fun removeLocksOutsideKernel() = current.removeLocksOutsideKernel()

    override fun moveToKernel(conversationId: String): Boolean = current.moveToKernel(conversationId)
    override fun removeFromKernel(conversationId: String) = current.removeFromKernel(conversationId)
    override fun releaseKernelConversations() = current.releaseKernelConversations()

    override fun guardsProtectedCode(): Boolean = current.guardsProtectedCode()
    override fun setProtectedCode(code: String): Boolean = current.setProtectedCode(code)
    override fun removeProtectedCode() = current.removeProtectedCode()
    override fun isProtectedCode(text: String): Boolean = current.isProtectedCode(text)
}
