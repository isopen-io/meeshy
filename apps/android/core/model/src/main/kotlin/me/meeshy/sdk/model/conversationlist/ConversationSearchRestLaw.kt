package me.meeshy.sdk.model.conversationlist

/**
 * Au repos, la barre de recherche de la liste est une capsule compacte : la
 * moitié de la largeur offerte. Elle ne s'agrandit qu'au focus, ou tant qu'une
 * requête filtre la liste (#25393). Miroir iOS `ConversationSearchRestLaw`
 * (#25385) et web `searchBarExpanded` / `searchPlateShare`.
 */
object ConversationSearchRestLaw {
    const val REST_SHARE: Float = 0.5f

    fun isExpanded(focused: Boolean, queryIsEmpty: Boolean): Boolean = focused || !queryIsEmpty

    fun plateFraction(expanded: Boolean): Float = if (expanded) 1f else REST_SHARE
}
