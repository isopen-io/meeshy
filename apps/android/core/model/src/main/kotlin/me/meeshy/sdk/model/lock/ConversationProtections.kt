package me.meeshy.sdk.model.lock

/** Le code PIN principal garde les verrous : il ne part pas avant eux. */
public enum class MasterPinRemoval { OFFERED, KEPT_BY_LOCKS, UNAVAILABLE }

/**
 * Ce que « Codes et protections » propose, le code PIN principal saisi (#26785, miroir de `ConversationProtectionSettings`
 * d'iOS). [protectedCount] : les chats protégés hors du Kernel ; [lockCount] : tous les verrous. Un chat rangé dans le
 * Kernel n'est ni compté ni nommé ici.
 */
public data class ConversationProtections(val protectedCount: Int = 0, val lockCount: Int = 0, val asksCode: Boolean = false) {
    public val offersUnlockAll: Boolean get() = protectedCount > 0

    /** Le code de recherche ne se règle que s'il a des chats à cacher, ou s'il est déjà posé. */
    public val offersCodeAccess: Boolean get() = protectedCount > 0 || asksCode

    /** Des verrous comptés l'expliquent ; sinon la suppression ne se propose pas, sans dire pourquoi. */
    public val masterPinRemoval: MasterPinRemoval
        get() = when {
            protectedCount > 0 -> MasterPinRemoval.KEPT_BY_LOCKS
            lockCount > 0 -> MasterPinRemoval.UNAVAILABLE
            else -> MasterPinRemoval.OFFERED
        }
}
