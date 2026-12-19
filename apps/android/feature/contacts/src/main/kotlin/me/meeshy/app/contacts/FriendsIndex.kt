package me.meeshy.app.contacts

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import java.util.Locale
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.AlphabetGroup
import me.meeshy.sdk.model.friend.AlphabetIndex
import me.meeshy.sdk.model.friend.resolvedName
import me.meeshy.sdk.model.rail.SectionRailState

/** Le nom qu'une ligne d'ami montre : le nom donné, sinon le profil, sinon le pseudo, sinon « ? ». */
internal val FriendRequestUser.shownName: String
    get() = resolvedName.ifBlank { username.ifBlank { "?" } }

/**
 * L'index d'une liste rangée par lettre (vue Amis v2, C1–C5) : ses groupes ([groups] `null` : l'ordre servi, sans
 * en-tête), les lettres remplies, la place de chaque en-tête dans la liste paresseuse, et si le rail se pose.
 */
internal data class LetterIndex<T>(
    val groups: List<AlphabetGroup<T>>?,
    val filled: List<String>,
    val headers: Map<String, Int>,
    val showsRail: Boolean,
) {
    internal companion object {
        fun <T> none(): LetterIndex<T> = LetterIndex(null, emptyList(), emptyMap(), showsRail = false)

        /**
         * [leading] : les éléments de la liste avant le premier en-tête de lettre. Le rail se pose sur une liste assez
         * longue pour défiler, hors recherche ([AlphabetIndex.showsRail]).
         */
        fun <T> of(items: List<T>, locale: Locale, leading: Int, isSearching: Boolean, name: (T) -> String): LetterIndex<T> {
            val groups = AlphabetIndex.groups(items, locale, name)
            return LetterIndex(
                groups = groups,
                filled = AlphabetIndex.filled(groups),
                headers = AlphabetIndex.headerIndices(groups, leading),
                showsRail = AlphabetIndex.showsRail(items.size, isSearching),
            )
        }
    }
}

/**
 * L'index de la section « Amis » : mes amis se rangent par lettre quand leur section est seule à l'écran, hors recherche
 * ([FriendsSections.alphabetizesFriends]). Avant le premier en-tête : [invites] cartes d'invitation, puis le titre.
 */
@Composable
internal fun rememberFriendsIndex(
    sections: FriendsSections,
    rail: SectionRailState<String>,
    isSearching: Boolean,
    invites: Int,
): LetterIndex<FriendRequestUser> {
    val locale = LocalConfiguration.current.locales[0]
    val alphabetizes = sections.alphabetizesFriends(rail, isSearching)
    return remember(sections.friends, alphabetizes, locale, invites, isSearching) {
        if (!alphabetizes) {
            LetterIndex.none<FriendRequestUser>()
        } else {
            LetterIndex.of(sections.friends, locale, leading = invites + 1, isSearching = isSearching) { it.shownName }
        }
    }
}
