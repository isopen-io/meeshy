package me.meeshy.sdk.model.lock

/**
 * Quitter un compte n'efface les codes des chats que si l'appareil ne garde plus la session d'AUCUN compte (#20761, la loi
 * d'iOS). Un compte gardé se rouvre sans mot de passe : ses chats doivent alors redemander leur code. Un compte quitté mais
 * gardé en est un, comme celui qui reste quand un second se déconnecte. Rien n'y désigne un compte propriétaire : effacer
 * « ses » codes au départ de l'un ouvrirait les chats de l'autre.
 */
public object ConversationLockExitRule {
    public fun wipesLocks(keptAccountIds: Set<String>): Boolean = keptAccountIds.isEmpty()
}
