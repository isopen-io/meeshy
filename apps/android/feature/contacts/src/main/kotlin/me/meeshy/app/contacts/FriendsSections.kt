package me.meeshy.app.contacts

import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.friend.ConnectAction

/**
 * La vue Amis (#21317) : UNE liste en trois sections, chacune masquée quand elle est vide.
 * « À répondre » porte les demandes reçues, « Suggestions » les personnes proposées aujourd'hui,
 * « En attente » les demandes envoyées. Une personne n'apparaît que dans UNE section : celle à
 * qui une demande est déjà partie, ou qui m'en a envoyé une, quitte les suggestions.
 */
internal data class FriendsSections(
    val toAnswer: List<FriendRequest> = emptyList(),
    val suggestions: List<DiscoverRow> = emptyList(),
    val pending: List<FriendRequest> = emptyList(),
) {
    val isEmpty: Boolean get() = toAnswer.isEmpty() && suggestions.isEmpty() && pending.isEmpty()

    companion object {
        fun of(requests: RequestsUiState, discover: DiscoverUiState): FriendsSections {
            val toAnswer = requests.received.rows
            val pending = requests.sent.rows
            val alreadyListed = toAnswer.map { it.senderId }.toSet() + pending.map { it.receiverId }.toSet()
            val suggestions = if (discover.isShowingSuggestions) {
                discover.rows.filter { row ->
                    row.user.id !in alreadyListed &&
                        (row.connect == ConnectAction.Connect || row.connect == ConnectAction.Pending)
                }
            } else {
                emptyList()
            }
            return FriendsSections(toAnswer = toAnswer, suggestions = suggestions, pending = pending)
        }

        /** Le squelette n'apparaît que si RIEN n'a encore répondu : ni les demandes, ni les suggestions. */
        fun showsSkeleton(requests: RequestsUiState, discover: DiscoverUiState): Boolean =
            requests.showSkeleton && discover.isLoading && of(requests, discover).isEmpty
    }
}
