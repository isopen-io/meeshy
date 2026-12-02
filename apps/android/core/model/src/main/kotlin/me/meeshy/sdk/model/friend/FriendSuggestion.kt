package me.meeshy.sdk.model.friend

import kotlinx.serialization.Serializable

/**
 * Ce qui relie le lecteur à une personne proposée (#21314), miroir de
 * `FriendSuggestionReason` (`packages/shared/types/friend-suggestions.ts`). [strength] range les
 * raisons de la plus forte (0) à la plus faible, dans l'ordre de `FRIEND_SUGGESTION_REASON_KINDS`.
 */
sealed interface FriendSuggestionReason {
    val strength: Int

    data object InYourContacts : FriendSuggestionReason {
        override val strength: Int = 0
    }

    data object HasYouInContacts : FriendSuggestionReason {
        override val strength: Int = 1
    }

    data class MutualFriends(val count: Int) : FriendSuggestionReason {
        override val strength: Int = 2
    }

    data class InAFriendsContacts(val count: Int) : FriendSuggestionReason {
        override val strength: Int = 3
    }

    data class SharedCommunity(val count: Int, val communityName: String?) : FriendSuggestionReason {
        override val strength: Int = 4
    }

    data class SharedLanguage(val languages: List<String>) : FriendSuggestionReason {
        override val strength: Int = 5
    }
}

/**
 * Une raison telle qu'elle voyage : plate et tolérante. Une `kind` que ce client ne connaît pas, ou
 * une raison dont un champ requis manque, se lit `null` par [toReason] et s'ignore — une raison
 * ajoutée par la passerelle ne casse jamais le décodage d'une liste.
 */
@Serializable
data class FriendSuggestionReasonWire(
    val kind: String = "",
    val count: Int? = null,
    val communityName: String? = null,
    val languages: List<String>? = null,
) {
    fun toReason(): FriendSuggestionReason? = when (kind) {
        KIND_IN_YOUR_CONTACTS -> FriendSuggestionReason.InYourContacts
        KIND_HAS_YOU_IN_CONTACTS -> FriendSuggestionReason.HasYouInContacts
        KIND_MUTUAL_FRIENDS -> count?.takeIf { it > 0 }?.let { FriendSuggestionReason.MutualFriends(it) }
        KIND_IN_A_FRIENDS_CONTACTS -> count?.takeIf { it > 0 }?.let { FriendSuggestionReason.InAFriendsContacts(it) }
        KIND_SHARED_COMMUNITY ->
            count?.takeIf { it > 0 }?.let { FriendSuggestionReason.SharedCommunity(it, communityName?.takeIf(String::isNotBlank)) }
        KIND_SHARED_LANGUAGE ->
            languages?.filter(String::isNotBlank)?.takeIf { it.isNotEmpty() }?.let { FriendSuggestionReason.SharedLanguage(it) }
        else -> null
    }

    companion object {
        const val KIND_IN_YOUR_CONTACTS: String = "in-your-contacts"
        const val KIND_HAS_YOU_IN_CONTACTS: String = "has-you-in-contacts"
        const val KIND_MUTUAL_FRIENDS: String = "mutual-friends"
        const val KIND_IN_A_FRIENDS_CONTACTS: String = "in-a-friends-contacts"
        const val KIND_SHARED_COMMUNITY: String = "shared-community"
        const val KIND_SHARED_LANGUAGE: String = "shared-language"
    }
}

/** Une personne proposée aujourd'hui. Aucune présence ne voyage avec elle : le contrat n'a pas de champ pour. */
@Serializable
data class FriendSuggestion(
    val id: String,
    val username: String = "",
    val displayName: String = "",
    val avatarUrl: String? = null,
    val reasons: List<FriendSuggestionReasonWire> = emptyList(),
) {
    /** Le nom à afficher : le nom public, sinon l'identifiant, sinon « ? ». */
    val resolvedName: String
        get() = displayName.takeIf { it.isNotBlank() } ?: username.ifBlank { "?" }

    /** La raison à AFFICHER quand il n'y a de place que pour une : la plus forte ; `null` si aucune n'est connue. */
    val primaryReason: FriendSuggestionReason?
        get() = FriendSuggestionReasons.primary(reasons.mapNotNull { it.toReason() })
}

/** La charge de `GET /directory/suggestions` : la sélection du jour, dans l'ordre servi. */
@Serializable
data class FriendSuggestionsPayload(
    val day: String = "",
    val dailyLimit: Int = 0,
    val refreshesAt: String? = null,
    val suggestions: List<FriendSuggestion> = emptyList(),
)

/** Miroir de `primarySuggestionReason` (`packages/shared/types/friend-suggestions.ts`). */
object FriendSuggestionReasons {
    fun primary(reasons: List<FriendSuggestionReason>): FriendSuggestionReason? = reasons.minByOrNull { it.strength }
}

/**
 * La pastille du bouton Amis des en-têtes Chats et Feed (#21316) : le nombre de demandes d'amis
 * reçues en attente, plafonné ; `null` = pas de pastille.
 */
object FriendRequestsBadge {
    private const val CAP = 99

    fun text(pendingReceived: Int): String? = when {
        pendingReceived <= 0 -> null
        pendingReceived > CAP -> "$CAP+"
        else -> pendingReceived.toString()
    }
}

/**
 * La bande de suggestions de la liste de conversations (#21316) : montrée au nouvel arrivant
 * seulement, et jamais vide. Les cartes suivent l'ordre servi ; une personne écartée, devenue amie
 * ou qui m'a écrit la première quitte la bande, une demande envoyée y reste « En attente ».
 */
object FriendSuggestionStrip {
    /** Au-delà de ce nombre de conversations, le lecteur n'est plus un nouvel arrivant (iso iOS). */
    const val NEWCOMER_MAX_CONVERSATIONS: Int = 10

    enum class CardState { Addable, Pending }

    data class Card(val suggestion: FriendSuggestion, val state: CardState)

    fun isNewcomer(conversationCount: Int): Boolean = conversationCount <= NEWCOMER_MAX_CONVERSATIONS

    fun cards(
        suggestions: List<FriendSuggestion>,
        dismissedIds: Set<String>,
        statusOf: (String) -> FriendshipStatus,
    ): List<Card> = suggestions
        .filter { it.id.isNotBlank() && it.id !in dismissedIds }
        .mapNotNull { suggestion ->
            when (statusOf(suggestion.id)) {
                FriendshipStatus.None -> Card(suggestion, CardState.Addable)
                is FriendshipStatus.PendingSent -> Card(suggestion, CardState.Pending)
                FriendshipStatus.Friend, is FriendshipStatus.PendingReceived -> null
            }
        }

    fun shows(conversationCount: Int, cards: List<Card>): Boolean = isNewcomer(conversationCount) && cards.isNotEmpty()
}
