package me.meeshy.sdk.lock

import java.security.MessageDigest
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore

/**
 * Hashes a PIN for storage — never persist a PIN in plaintext. Port of iOS
 * `ConversationLockManager.sha256`.
 */
internal object PinHasher {
    fun hash(pin: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(pin.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}

/**
 * Local PIN-based lock for conversations — port of iOS `ConversationLockManager`.
 * A 6-digit master PIN gates unlocking; each locked conversation additionally
 * carries its own 4-digit PIN. Both are stored hashed, compared by hash.
 */
interface ConversationLockStore {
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
     * remove that did remove, force remove, logout wipe), so a Settings row or a gate can follow it
     * without re-reading the vault.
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

    fun hasMasterPin(): Boolean
    fun setMasterPin(pin: String)
    fun verifyMasterPin(pin: String): Boolean

    /** No-op while any conversation is still locked — see [forceRemoveMasterPin]. */
    fun removeMasterPin()

    /** Bypasses the [removeMasterPin] guard — for unlock-all / logout wipe. Le code des chats protégés part avec lui. */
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

    fun setLock(conversationId: String, pin: String)
    fun verifyLock(conversationId: String, pin: String): Boolean

    /** Sans verrou, le chat quitte aussi le Kernel. */
    fun removeLock(conversationId: String)
    fun removeAllLocks()

    /** « Déverrouiller tout » ne déverrouille aucun chat rangé dans un Kernel, quel que soit le compte qui l'a rangé. */
    fun removeLocksOutsideKernel()

    /**
     * Les chats de [conversationIds] à tenir hors de la liste, même quand le coffre ne s'énumère plus (une entrée abîmée
     * suffit) : chacun se lit alors seul, et ce qui ne se lit pas compte comme protégé.
     */
    fun shelterFor(conversationIds: Collection<String>): ConversationShelter

    /** Seul un chat protégé s'y range, et seulement si ce serveur sert le Kernel. `false` : rien n'a changé. */
    fun moveToKernel(conversationId: String): Boolean

    /** Il redevient protégé, avec son code. Sans effet sur un chat qu'un autre compte de l'appareil a rangé. */
    fun removeFromKernel(conversationId: String)

    /** Le Kernel du compte ouvert n'existe plus : ce que CE compte y rangeait redevient protégé. */
    fun releaseKernelConversations()

    /** Changer ou retirer le code demande alors d'abord le code PIN principal. */
    fun guardsProtectedCode(): Boolean

    /** `false` : code trop court, ou refusé par le coffre. L'ancien reste. */
    fun setProtectedCode(code: String): Boolean
    fun removeProtectedCode()

    /** Le texte tapé dans la recherche est-il ce code ? */
    fun isProtectedCode(text: String): Boolean

    /**
     * L'effacement complet (iOS `resetForLogout`) : codes des chats, liste du Kernel, code PIN principal et code de recherche.
     * Rien n'y est rangé par compte, donc il n'a lieu que lorsque l'appareil ne garde plus la session d'AUCUN compte
     * ([me.meeshy.sdk.model.lock.ConversationLockExitRule], #20761).
     */
    fun resetForLogout() {
        removeAllLocks()
        forceRemoveMasterPin()
    }
}

/** Volatile lock store — for tests and previews : la logique du vrai, sur un coffre en mémoire. */
class InMemoryConversationLockStore(
    kernelServed: StateFlow<Boolean> = MutableStateFlow(false),
    vault: SecureStore = InMemorySecureStore(),
    account: OpenAccount = InMemoryOpenAccount(),
) : ConversationLockStore by EncryptedConversationLockStore(vault, kernelServed, account)
