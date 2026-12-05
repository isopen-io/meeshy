package me.meeshy.app.conversations

import androidx.compose.runtime.Composable
import me.meeshy.sdk.model.conversationlist.ConversationFilterComposition
import me.meeshy.sdk.model.friend.FriendSuggestionStrip
import me.meeshy.sdk.model.game.FriendsAttention

/**
 * Ce que l'hôte de la liste branche pour les amis (#21316) : la pastille et les deux boutons de
 * l'en-tête, et la bande de suggestions du nouvel arrivant. [suggestionBand] est `null` tant qu'il
 * n'y a personne à proposer ; [onNewcomer] est appelé quand la liste est celle d'un nouvel arrivant,
 * pour que l'hôte ne lise les suggestions que dans ce cas.
 */
data class ConversationListFriendsEntry(
    val attention: FriendsAttention = FriendsAttention.None,
    val onOpenMap: () -> Unit = {},
    val onOpenFriends: () -> Unit = {},
    val onNewcomer: () -> Unit = {},
    val suggestionBand: (@Composable () -> Unit)? = null,
)

/**
 * Où la bande de suggestions a sa place : sur la liste ENTIÈRE (ni recherche, ni filtre) d'un
 * nouvel arrivant — peuplée ou vide. Jamais sur un squelette, une erreur ou un résultat filtré.
 */
internal object NewcomerSuggestionBand {
    fun isEligible(state: ConversationListUiState, content: ConversationListContent): Boolean =
        (content == ConversationListContent.Populated || content == ConversationListContent.ColdEmpty) &&
            state.searchText.isBlank() &&
            ConversationFilterComposition.isNeutral(state.selectedFilters) &&
            FriendSuggestionStrip.isNewcomer(state.conversations.size)
}
