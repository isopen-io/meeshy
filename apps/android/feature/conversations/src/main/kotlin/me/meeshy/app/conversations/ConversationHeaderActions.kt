package me.meeshy.app.conversations

/** A trailing action rendered in the conversation list's [CollapsibleHeader]. */
enum class ConversationHeaderAction {
    UNLOCK_ALL,
    LOCK_SECURITY_MENU,
    FRIENDS_MAP,
    FRIENDS,
    NEW_CONVERSATION,
}

/**
 * Composition pure du bandeau d'actions de l'en-tête Chats — source de vérité
 * unique de « quelle action, dans quel ordre ». Les deux verrous de sécurité
 * (Android sans équivalent iOS) mènent quand ils sont actifs ; la carte des
 * amis, la vue Amis (#21316) et la nouvelle conversation (parité iOS) sont
 * TOUJOURS présents et jamais réordonnés. Créer un lien de partage n'a plus de
 * disque : il vit dans le menu d'appui long du « + », comme sur iOS (#21857) —
 * [ConversationHeaderActionsTest] verrouille l'ordre.
 */
fun conversationHeaderActions(
    canUnlockAll: Boolean,
    hasMasterPin: Boolean,
): List<ConversationHeaderAction> = buildList {
    if (canUnlockAll) add(ConversationHeaderAction.UNLOCK_ALL)
    if (hasMasterPin) add(ConversationHeaderAction.LOCK_SECURITY_MENU)
    add(ConversationHeaderAction.FRIENDS_MAP)
    add(ConversationHeaderAction.FRIENDS)
    add(ConversationHeaderAction.NEW_CONVERSATION)
}

/**
 * Gabarit de l'en-tête Chats, à l'iso d'iOS (#21857) : disques de verre `.s40` (40 dp dessinés, cible de 48 dp),
 * 12 dp visibles entre deux disques (`MeeshySpacing.md`), glyphe Material de 20 dp (les 18 pt d'un symbole SF, le
 * cadre Material gardant 2 dp de marge), titre au corps display de 28 sp.
 */
object ConversationHeaderMetrics {
    const val ACTION_DIAMETER_DP = 40
    const val ACTION_ICON_DP = 20
    const val ACTION_TARGET_DP = 48
    const val ACTION_GAP_DP = 4
    const val TITLE_SP = 28
}
