package me.meeshy.sdk.lock

import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.EmptyCoroutineContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.lock.LockPinOracle
import me.meeshy.sdk.model.lock.PinAttemptOutcome
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore

/**
 * Local PIN-based lock for conversations — port of iOS `ConversationLockManager`.
 * A 6-digit master PIN gates unlocking; each locked conversation additionally
 * carries its own 4-digit PIN. Both are kept salted and slowly derived
 * ([me.meeshy.sdk.model.lock.ConversationPinCredential]), and every wrong try is
 * counted ([me.meeshy.sdk.model.lock.ConversationPinThrottle], #15076) : poser ou
 * essayer un code est LENT, donc se fait dans [derivation] ([deriving], [oracle]).
 */
interface ConversationLockStore {
    /**
     * Les codes d'UN compte de l'appareil, ouvert ou non (#20764) : ce qui nomme son compte (un push, sa bannière, son geste) se
     * juge chez lui. `null` : on ne sait pas chez qui, donc un chat verrouillé par un seul compte est verrouillé.
     */
    fun forAccount(accountId: String?): ConversationLockStore = this

    val lockedConversationIds: Set<String>

    /**
     * Reactive mirror of [lockedConversationIds] — port of iOS
     * `ConversationLockManager`'s `@Published lockedConversationIds`, which the
     * conversation list observes directly so a lock/unlock re-evaluates every
     * row. Emits the full current snapshot on every mutation (never a delta).
     */
    val lockedConversationIdsFlow: StateFlow<Set<String>>

    /**
     * Reactive mirror of [hasMasterPin] — emits on every mutation of the master PIN (set, guarded
     * remove that did remove, force remove), so a Settings row or a gate can follow it without
     * re-reading the vault.
     */
    val masterPinConfigured: StateFlow<Boolean>

    /**
     * Ce qui quitte la liste (#26785) : les chats protégés, et ceux que le Kernel de cet appareil range. Un Kernel que le
     * serveur ne sert plus n'en range aucun : ils redeviennent protégés, avec leur code.
     */
    val shelter: ConversationShelter

    /** Suit [shelter] en direct : verrou posé ou levé, rangement, Kernel servi ou non. */
    val shelterFlow: Flow<ConversationShelter>

    /** Un code cache « Chats protégés » (#26798). Illisible, il compte comme posé. */
    val asksProtectedCode: StateFlow<Boolean>

    /** Reactive count of locked conversations — always `lockedConversationIdsFlow.value.size`. */
    val lockCount: StateFlow<Int>

    /**
     * Cet appareil porte-t-il un code de chat, quel qu'il soit et quel que soit le compte à qui il est, ouvert ou non ? Un code
     * illisible compte comme posé.
     */
    val holdsCodes: Boolean
        get() = hasMasterPin() || lockedConversationIds.isNotEmpty() || asksProtectedCode.value

    /** Suit [holdsCodes] : un code posé ou retiré. */
    val holdsCodesFlow: Flow<Boolean>
        get() = combine(lockedConversationIdsFlow, masterPinConfigured, asksProtectedCode) { _, _, _ -> holdsCodes }.distinctUntilChanged()

    /** Où un code se dérive. Le vrai magasin y met un fil à part ; un magasin en mémoire, celui de l'appelant. */
    val derivation: CoroutineContext get() = EmptyCoroutineContext

    fun hasMasterPin(): Boolean

    /** `false` : rien n'est écrit, un code déjà posé reste le seul valable. */
    fun setMasterPin(pin: String): Boolean

    /** Un essai, compté : passé les essais libres, il faut attendre, même pour le bon code. */
    fun attemptMasterPin(pin: String): PinAttemptOutcome
    fun verifyMasterPin(pin: String): Boolean = attemptMasterPin(pin) == PinAttemptOutcome.Granted

    /** No-op while any conversation is still locked — see [forceRemoveMasterPin]. */
    fun removeMasterPin()

    /** Bypasses the [removeMasterPin] guard, for unlock-all. Le code des chats protégés part avec lui. */
    fun forceRemoveMasterPin()

    /**
     * Lecture de la PORTE DU ROUTEUR et de l'interface. Un coffre perdu en entier n'a plus aucun verrou (décision #19088 —
     * la porte d'une app ouverte ne bloque pas une conversation sur un code que plus rien ne peut vérifier). Une seule
     * entrée abîmée, elle, garde son chat fermé : « Déverrouiller tout », derrière le code PIN principal, la retire.
     */
    fun isLocked(conversationId: String): Boolean

    /**
     * Lecture de ce qui paraît HORS de l'app ouverte (miroir de `NSEConversationLock.locked || .unknown`, iOS) : un
     * verrou qu'on ne peut pas lire compte comme posé. Lue par [sealsContentOf] et [unprotected].
     */
    fun isLockedOrUnknown(conversationId: String): Boolean = isLocked(conversationId)

    /**
     * L'app, ouverte devant l'utilisateur, prend acte d'un coffre recréé : ses verrous sont perdus, la porte du routeur
     * l'applique déjà, et les pushs cessent d'être scellés pour un verrou qui n'existe plus. `true` la seule fois où des codes
     * viennent d'être perdus pour de bon : l'appelant le dit. Un coffre qui ne s'ouvre pas cette fois n'a rien perdu.
     */
    fun acknowledgeLostLocks(): Boolean = false

    /** `false` : le coffre n'a pas gardé le code, le chat n'est pas verrouillé par lui. */
    fun setLock(conversationId: String, pin: String): Boolean

    /** [attemptMasterPin], pour le code de ce chat. */
    fun attemptLock(conversationId: String, pin: String): PinAttemptOutcome
    fun verifyLock(conversationId: String, pin: String): Boolean = attemptLock(conversationId, pin) == PinAttemptOutcome.Granted

    /** Sans verrou, le chat quitte aussi le Kernel. */
    fun removeLock(conversationId: String)
    fun removeAllLocks()

    /** « Déverrouiller tout » ne déverrouille aucun chat rangé dans le Kernel. */
    fun removeLocksOutsideKernel()

    /**
     * Les chats de [conversationIds] à tenir hors de la liste, même quand le coffre ne s'énumère plus (une entrée abîmée
     * suffit) : chacun se lit alors seul, et ce qui ne se lit pas compte comme protégé.
     */
    fun shelterFor(conversationIds: Collection<String>): ConversationShelter

    /** Seul un chat protégé s'y range, et seulement si ce serveur sert le Kernel. `false` : rien n'a changé. */
    fun moveToKernel(conversationId: String): Boolean

    /** Il redevient protégé, avec son code. */
    fun removeFromKernel(conversationId: String)

    /** Le Kernel n'existe plus : ce qu'il rangeait redevient protégé. */
    fun releaseKernelConversations()

    /** Changer ou retirer le code demande alors d'abord le code PIN principal. */
    fun guardsProtectedCode(): Boolean

    /** `false` : code trop court, ou refusé par le coffre. L'ancien reste. */
    fun setProtectedCode(code: String): Boolean
    fun removeProtectedCode()

    /** Le texte tapé dans la recherche est-il ce code ? */
    fun isProtectedCode(text: String): Boolean
}

/** Poser ou essayer un code, hors du fil qui le demande. */
suspend fun <T> ConversationLockStore.deriving(block: ConversationLockStore.() -> T): T = withContext(derivation) { block() }

/** Les essais que juge ce magasin, pour toute feuille de code ([me.meeshy.sdk.model.lock.LockPinKeypad]). */
fun ConversationLockStore.oracle(): LockPinOracle = object : LockPinOracle {
    override suspend fun attemptMasterPin(pin: String) = deriving { attemptMasterPin(pin) }
    override suspend fun attemptLock(conversationId: String, pin: String) = deriving { attemptLock(conversationId, pin) }
}

/** Volatile lock store — for tests and previews : la logique du vrai, sur un coffre en mémoire et un seul compte par défaut. */
class InMemoryConversationLockStore(
    kernelServed: StateFlow<Boolean> = MutableStateFlow(false),
    vault: SecureStore = InMemorySecureStore(),
    account: OpenAccount = InMemoryOpenAccount("me"),
    known: KnownAccounts = KnownAccounts { emptySet() },
) : ConversationLockStore by AccountConversationLockStore(
    vault,
    kernelServed,
    account,
    known,
    heirs = InMemoryLockHeirs(),
    iterations = 1,
)
