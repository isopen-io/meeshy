package me.meeshy.app.contacts

import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.model.friend.PeopleSearch
import me.meeshy.sdk.model.rail.RailSection
import me.meeshy.sdk.model.rail.SectionRailState

/**
 * La vue Amis (#21317, #22022) : UNE liste en trois sections, chacune masquée quand elle est vide.
 * « À répondre » porte les demandes reçues ; « Amis » mes amis, puis, sous le sous-titre « En attente »,
 * les demandes envoyées ; « Suggestions » les personnes proposées aujourd'hui. Une personne n'apparaît
 * que dans UNE section : celle à qui une demande est déjà partie, qui m'en a envoyé une, ou qui est
 * déjà mon amie, quitte les suggestions.
 */
internal data class FriendsSections(
    val toAnswer: List<FriendRequest> = emptyList(),
    val friends: List<FriendRequestUser> = emptyList(),
    val pending: List<FriendRequest> = emptyList(),
    val suggestions: List<DiscoverRow> = emptyList(),
) {
    val isEmpty: Boolean get() = toAnswer.isEmpty() && friends.isEmpty() && pending.isEmpty() && suggestions.isEmpty()

    /** La section « Amis » tient ses amis et ses demandes en attente : elle paraît dès que l'un des deux existe. */
    val hasFriendsSection: Boolean get() = friends.isNotEmpty() || pending.isNotEmpty()

    /**
     * Les sections telles que le rail les lit (planche des vues complexes, V1), dans l'ordre de la liste. « Jouer » et
     * « Du nouveau » n'existent pas encore sur Android : elles n'ont pas de puce. « Suggestions » n'a pas de compte.
     * La puce « Amis » compte mes AMIS seulement : une demande en attente n'est pas encore une amie, et son nombre est
     * dit par le sous-titre « En attente · n » ; sans ami (seulement des demandes en attente), la puce n'a pas de compte.
     */
    val railSections: List<RailSection<String>>
        get() = listOf(
            RailSection(TO_ANSWER, toAnswer.size),
            RailSection(FRIENDS, friends.size + pending.size, counted = friends.isNotEmpty(), tally = friends.size),
            RailSection(SUGGESTIONS, suggestions.size, counted = false),
        )

    /**
     * Mes amis se rangent par lettre (vue Amis v2, C3) quand la section « Amis » est seule à l'écran, hors recherche —
     * iso `FriendsSections.alphabetizesFriends` (iOS) : sous « Tout » avec d'autres sections, l'ordre servi reste.
     */
    fun alphabetizesFriends(rail: SectionRailState<String>, isSearching: Boolean): Boolean {
        if (isSearching || friends.isEmpty()) return false
        val visible = listOfNotNull(
            TO_ANSWER.takeIf { toAnswer.isNotEmpty() && rail.shows(it) },
            FRIENDS.takeIf { rail.shows(it) },
            SUGGESTIONS.takeIf { suggestions.isNotEmpty() && rail.shows(it) },
        )
        return visible == listOf(FRIENDS)
    }

    /**
     * Mes listes pendant une recherche (vue Amis v3, M2) : les demandes reçues, mes amis et les demandes envoyées dont le
     * nom, le @pseudo ou le nom que je leur ai donné répond à [query] ([PeopleSearch]). Les suggestions n'en sont pas :
     * l'annuaire répond à leur place.
     */
    fun matching(query: String): FriendsSections = FriendsSections(
        toAnswer = toAnswer.filter { PeopleSearch.matches(it.sender, query) },
        friends = friends.filter { PeopleSearch.matches(it, query) },
        pending = pending.filter { PeopleSearch.matches(it.receiver, query) },
    )

    /** Les personnes déjà listées dans mes sections : l'annuaire ne les redit pas à leur suite. */
    val listedIds: Set<String>
        get() = toAnswer.map { it.senderId }.toSet() + friends.map { it.id } + pending.map { it.receiverId }

    companion object {
        /** Les clés des sections, stables : la puce gardée par l'écran les retient. */
        const val TO_ANSWER: String = "to-answer"
        const val FRIENDS: String = "friends"
        const val SUGGESTIONS: String = "suggestions"

        fun of(
            requests: RequestsUiState,
            discover: DiscoverUiState,
            friends: List<FriendRequestUser> = emptyList(),
        ): FriendsSections {
            val toAnswer = requests.received.rows
            val pending = requests.sent.rows
            val alreadyListed = toAnswer.map { it.senderId }.toSet() + pending.map { it.receiverId }.toSet() +
                friends.map { it.id }.toSet()
            val suggestions = if (discover.isShowingSuggestions) {
                discover.rows.filter { row ->
                    row.user.id !in alreadyListed &&
                        (row.connect == ConnectAction.Connect || row.connect == ConnectAction.Pending)
                }
            } else {
                emptyList()
            }
            return FriendsSections(toAnswer = toAnswer, friends = friends, pending = pending, suggestions = suggestions)
        }

        /**
         * Le squelette tient tant que la liste est vide et qu'une de ses trois sources n'a pas encore répondu (#22531) :
         * « personne à afficher » ne se dit qu'une fois les amis, les demandes et les suggestions réglés, jamais avant.
         * Une source en erreur est réglée : l'état vide en dit alors autant que le squelette, sans le faire durer.
         */
        fun showsSkeleton(
            requests: RequestsUiState,
            discover: DiscoverUiState,
            friends: List<FriendRequestUser> = emptyList(),
            friendsSettled: Boolean = true,
        ): Boolean {
            val suggestionsPending = discover.isLoading || (discover.showEmptyPrompt && discover.errorMessage == null)
            val requestsPending = requests.showSkeleton && requests.received.loadError == null && requests.sent.loadError == null
            return of(requests, discover, friends).isEmpty && (requestsPending || suggestionsPending || !friendsSettled)
        }
    }
}
