package me.meeshy.app.conversations

/** A trailing action rendered in the conversation list's [CollapsibleHeader]. */
enum class ConversationHeaderAction {
    FRIENDS_MAP,
    FRIENDS,
    NEW_CONVERSATION,
}

/**
 * Composition pure du bandeau d'actions de l'en-tête Chats — source de vérité unique de « quelle action, dans quel
 * ordre » — à l'iso d'iOS (#21857) : la carte des amis et des proches, la vue Amis (#21316), puis « + ». Créer un lien
 * de partage vit dans l'appui long du « + » ; « Tout déverrouiller » et le code maître vivent dans les Réglages
 * (`SecurityLockSection`), comme sur iOS. [ConversationHeaderActionsTest] verrouille l'ordre.
 */
fun conversationHeaderActions(): List<ConversationHeaderAction> = listOf(
    ConversationHeaderAction.FRIENDS_MAP,
    ConversationHeaderAction.FRIENDS,
    ConversationHeaderAction.NEW_CONVERSATION,
)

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
