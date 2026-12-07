package me.meeshy.sdk.model.friend

import java.text.Normalizer
import java.util.Locale
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.relation.RelationLevel

/** Un filtre de la section Amis (vue Amis v3, M1). [key] est la clé stable de sa puce, gardée par l'écran. */
public sealed interface FriendsFilter {
    public val key: String

    public data object All : FriendsFilter {
        override val key: String = "all"
    }

    public data class Circle(val level: RelationLevel) : FriendsFilter {
        override val key: String get() = level.wire.lowercase(Locale.ROOT)
    }

    public data object Online : FriendsFilter {
        override val key: String = "online"
    }

    public companion object {
        /** Le filtre d'une clé gardée ; une clé inconnue ou absente vaut « Tous ». */
        public fun of(key: String?): FriendsFilter = when (key) {
            Online.key -> Online
            else -> FriendsOrder.CIRCLES.firstOrNull { it.wire.lowercase(Locale.ROOT) == key }?.let(::Circle) ?: All
        }
    }
}

/** Une puce de filtre : son filtre, et le compte des amis qu'il retient (`null` pour « Tous »). */
public data class FriendsFilterChip(val filter: FriendsFilter, val count: Int?)

/**
 * LES FILTRES DE LA SECTION AMIS (vue Amis v3, M1, #22741) — iso `FriendsFilters` (iOS). Quand la section Amis est seule
 * à l'écran, une seconde rangée de puces la filtre par cercle et par présence : Tous · Sang n · Proches n · Amis n ·
 * Connaissances n · En ligne n. Une puce vide ne paraît pas ; le filtre et le tri se combinent (le filtre retient, le
 * tri range). Tout se décide ici, sans Compose.
 */
public object FriendsFilters {
    /**
     * Les puces de la rangée : « Tous », puis chaque cercle qui compte des amis, du plus proche au moins proche, puis
     * « En ligne ». Sans aucune puce à côté de « Tous », la rangée ne se pose pas.
     */
    public fun <T> chips(friends: List<T>, circle: (T) -> RelationLevel?, online: (T) -> Boolean): List<FriendsFilterChip> {
        val levels = friends.map(circle)
        val circles = FriendsOrder.CIRCLES.mapNotNull { level ->
            levels.count { it == level }.takeIf { it > 0 }?.let { FriendsFilterChip(FriendsFilter.Circle(level), it) }
        }
        val connected = friends.count(online)
        val presence = if (connected > 0) listOf(FriendsFilterChip(FriendsFilter.Online, connected)) else emptyList()
        val narrowing = circles + presence
        return if (narrowing.isEmpty()) emptyList() else listOf(FriendsFilterChip(FriendsFilter.All, null)) + narrowing
    }

    /** Le filtre en vigueur : celui demandé si sa puce paraît encore, sinon « Tous ». */
    public fun resolve(requested: FriendsFilter, chips: List<FriendsFilterChip>): FriendsFilter =
        if (chips.any { it.filter == requested }) requested else FriendsFilter.All

    /** Les amis que le filtre retient, dans l'ordre remis. */
    public fun <T> apply(filter: FriendsFilter, friends: List<T>, circle: (T) -> RelationLevel?, online: (T) -> Boolean): List<T> =
        when (filter) {
            FriendsFilter.All -> friends
            is FriendsFilter.Circle -> friends.filter { circle(it) == filter.level }
            FriendsFilter.Online -> friends.filter(online)
        }

    /** La rangée de filtres se pose quand la section Amis est seule à l'écran, hors recherche. */
    public fun showsRow(friendsAlone: Boolean, isSearching: Boolean): Boolean = friendsAlone && !isSearching
}

/**
 * LA RECHERCHE D'UNE PERSONNE (vue Amis v3, M2) — iso `PeopleSearch` (iOS) : elle répond sur le nom, le @pseudo et le nom
 * personnel que je lui ai donné (`contactName`), accents et casse repliés, dans toutes les sections.
 */
public object PeopleSearch {
    private val MARKS = Regex("\\p{M}+")

    /** Un texte prêt à comparer : accents et casse repliés (« Élodie » et « elodie » se valent). */
    public fun folded(text: String): String =
        Normalizer.normalize(text, Normalizer.Form.NFKD).replace(MARKS, "").lowercase(Locale.ROOT)

    /**
     * La requête prête à comparer : sans blancs autour ni « @ » de tête, accents et casse repliés ; `null` sous
     * [minimumLength] caractères (la recherche n'est pas active : tout le monde répond).
     */
    public fun needle(query: String, minimumLength: Int = 1): String? {
        val trimmed = query.trim().removePrefix("@").trim()
        if (trimmed.length < minimumLength.coerceAtLeast(1)) return null
        return folded(trimmed)
    }

    /** La personne répond-elle à la recherche ? Sur son nom, son @pseudo ou le nom personnel que je lui ai donné. */
    public fun matches(query: String, name: String?, username: String?, contactName: String?, minimumLength: Int = 1): Boolean {
        val needle = needle(query, minimumLength) ?: return true
        return listOf(name, username, contactName).any { field -> field != null && folded(field).contains(needle) }
    }

    public fun matches(person: FriendRequestUser?, query: String, minimumLength: Int = 1): Boolean =
        matches(query, person?.profileName, person?.username, person?.contactName, minimumLength)
}
