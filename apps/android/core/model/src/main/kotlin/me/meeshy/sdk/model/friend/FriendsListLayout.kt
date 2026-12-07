package me.meeshy.sdk.model.friend

import java.util.Locale

/**
 * LA LISTE DE MES AMIS TELLE QU'ELLE SE POSE (vue Amis v3, L4 et M1, #22741) : les amis retenus par le filtre puis rangés
 * par le tri, leurs groupes sous leurs en-têtes, et l'index alphabétique quand il a lieu d'être.
 *
 * - Pendant une recherche, l'ordre remis reste : ni filtre, ni tri, ni en-tête, ni index.
 * - [headed] : la section Amis est seule à l'écran. Alors seulement les en-têtes se posent — les lettres sous
 *   l'alphabet, un en-tête par cercle sous le cercle, aucun sous les autres tris. Le tri, lui, range toujours la liste.
 * - L'index des lettres ne se pose que sous l'alphabet, sur une liste assez longue ([AlphabetIndex.showsRail]).
 */
public data class FriendsListLayout<T>(
    /** Les amis à montrer, dans leur ordre. */
    val friends: List<T>,
    /** Les mêmes, par groupes ; un groupe sans en-tête ne pose que ses lignes. */
    val groups: List<FriendsOrderGroup<T>>,
    /** Les lettres remplies, dans l'ordre du rail (A → Z, « # »), quel que soit le sens du tri. */
    val filled: List<String>,
    /** La place de l'en-tête de chaque lettre dans la liste paresseuse. */
    val headers: Map<String, Int>,
    val showsRail: Boolean,
) {
    public companion object {
        /** L'ordre remis, tel quel : une recherche, ou une liste qu'aucun tri ne range. */
        public fun <T> served(friends: List<T>): FriendsListLayout<T> = FriendsListLayout(
            friends = friends,
            groups = if (friends.isEmpty()) emptyList() else listOf(FriendsOrderGroup(null, friends)),
            filled = emptyList(),
            headers = emptyMap(),
            showsRail = false,
        )

        /** [leading] : les éléments de la liste paresseuse avant la première ligne ou le premier en-tête des amis. */
        public fun <T> of(
            friends: List<T>,
            choice: FriendsOrderChoice,
            filter: FriendsFilter = FriendsFilter.All,
            headed: Boolean,
            isSearching: Boolean,
            leading: Int,
            locale: Locale = Locale.getDefault(),
            facts: (T) -> FriendsOrderFacts,
        ): FriendsListLayout<T> {
            if (isSearching) return served(friends)
            val read = friends.map { it to facts(it) }
            val kept = FriendsFilters.apply(filter, read, circle = { it.second.circle }, online = { it.second.online })
            val ordered = FriendsOrder.ordered(kept, choice, locale) { it.second }
            if (ordered.isEmpty()) return served(emptyList())
            val groups = if (headed) FriendsOrder.groups(ordered, choice.key) { it.second } else listOf(FriendsOrderGroup(null, ordered))
            val headers = LinkedHashMap<String, Int>()
            var index = leading
            for (group in groups) {
                val header = group.header
                if (header is FriendsOrderHeader.Letter) headers.putIfAbsent(header.letter, index)
                if (header != null) index += 1
                index += group.items.size
            }
            return FriendsListLayout(
                friends = ordered.map { it.first },
                groups = groups.map { group -> FriendsOrderGroup(group.header, group.items.map { it.first }) },
                filled = AlphabetIndex.LETTERS.filter { it in headers },
                headers = headers,
                showsRail = headers.isNotEmpty() && AlphabetIndex.showsRail(ordered.size, isSearching),
            )
        }
    }
}
