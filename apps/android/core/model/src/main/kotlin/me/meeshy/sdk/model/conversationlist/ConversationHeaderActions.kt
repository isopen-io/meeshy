package me.meeshy.sdk.model.conversationlist

import me.meeshy.sdk.model.accessibility.TapTargetGeometry

/** Une action de fin de l'en-tête Chats ; seule la nouvelle conversation est l'action principale de la vue. */
enum class ConversationHeaderAction {
    LOCK_SECURITY_MENU,
    FRIENDS_MAP,
    FRIENDS,
    CREATE_SHARE_LINK,
    NEW_CONVERSATION,
    ;

    val isPrimary: Boolean get() = this == NEW_CONVERSATION
}

/**
 * Composition pure du bandeau d'actions de l'en-tête Chats — source de vérité unique de « quelle action, dans quel
 * ordre ». Les deux entrées de sécurité, rares (« Tout déverrouiller », changer ou retirer le code principal), vivent
 * derrière UN seul menu ⋯ qui mène dès que l'une d'elles existe ; la carte des amis, la vue Amis (#21316), le lien de
 * partage et la nouvelle conversation (parité iOS) sont toujours présents, dans cet ordre, la principale en dernier.
 */
fun conversationHeaderActions(
    canUnlockAll: Boolean,
    hasMasterPin: Boolean,
): List<ConversationHeaderAction> = buildList {
    if (canUnlockAll || hasMasterPin) add(ConversationHeaderAction.LOCK_SECURITY_MENU)
    add(ConversationHeaderAction.FRIENDS_MAP)
    add(ConversationHeaderAction.FRIENDS)
    add(ConversationHeaderAction.CREATE_SHARE_LINK)
    add(ConversationHeaderAction.NEW_CONVERSATION)
}

/**
 * Gabarit des disques de verre de l'en-tête Chats (#21523, R1) : l'action principale garde 44 dp, les secondaires
 * s'allègent à 36 dp et portent chacune une marge horizontale qui écarte leurs zones de toucher de 48 dp, sans toucher
 * à l'espacement de la rangée partagée avec le fil et le profil.
 */
object ConversationHeaderMetrics {
    const val PRIMARY_DIAMETER_DP: Float = 44f
    const val SECONDARY_DIAMETER_DP: Float = 36f
    const val SECONDARY_MARGIN_DP: Float = 2f
    const val ROW_SPACING_DP: Float = 8f

    fun diameterDp(action: ConversationHeaderAction): Float =
        if (action.isPrimary) PRIMARY_DIAMETER_DP else SECONDARY_DIAMETER_DP

    fun marginDp(action: ConversationHeaderAction): Float =
        if (action.isPrimary) 0f else SECONDARY_MARGIN_DP

    private fun visualGapDp(a: ConversationHeaderAction, b: ConversationHeaderAction): Float =
        marginDp(a) + ROW_SPACING_DP + marginDp(b)

    /** Distance de centre à centre de deux disques voisins. */
    fun pitchDp(a: ConversationHeaderAction, b: ConversationHeaderAction): Float =
        diameterDp(a) / 2f + visualGapDp(a, b) + diameterDp(b) / 2f

    /** Vrai si les zones de toucher (48 dp au moins) de deux voisins se chevauchent. */
    fun neighboursOverlap(a: ConversationHeaderAction, b: ConversationHeaderAction): Boolean =
        TapTargetGeometry.overlaps(diameterDp(a), diameterDp(b), visualGapDp(a, b))
}
