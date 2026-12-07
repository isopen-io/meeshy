package me.meeshy.sdk.model.friend

import java.util.Locale
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.game.GloryRank
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.relation.RelationLevel

/** Un tri de la liste d'amis. [wire] est la valeur des vecteurs partagés, et celle gardée sur l'appareil. */
public enum class FriendsOrderKey(public val wire: String) {
    ALPHABET("alphabet"),
    STREAK("streak"),
    LEVEL("level"),
    RANK("rank"),
    SENIORITY("seniority"),
    CIRCLE("circle"),
    ACTIVITY("activity"),
    ;

    public companion object {
        /** Lecture EXACTE : une clé inconnue (version plus récente, valeur abîmée) n'est pas un tri. */
        public fun of(wire: String?): FriendsOrderKey? = entries.firstOrNull { it.wire == wire }
    }
}

/** Le tri en vigueur : sa clé, et son sens. */
public data class FriendsOrderChoice(
    val key: FriendsOrderKey = FriendsOrderKey.ALPHABET,
    val reversed: Boolean = false,
) {
    public companion object {
        /** L'alphabet, de A à Z. */
        public val Standard: FriendsOrderChoice = FriendsOrderChoice()

        /** Le choix lu sur l'appareil : `null` si la clé est absente ou inconnue ; un sens illisible vaut le sens naturel. */
        public fun stored(key: String?, reversed: Boolean?): FriendsOrderChoice? =
            FriendsOrderKey.of(key)?.let { FriendsOrderChoice(it, reversed == true) }
    }
}

/** Les en-têtes de la liste sous un tri : les lettres sous l'alphabet, les cercles sous le cercle, aucun ailleurs. */
public enum class FriendsOrderSections(public val wire: String) {
    LETTERS("letters"),
    CIRCLES("circles"),
    NONE("none"),
}

/** Ce que la loi lit d'un ami. Chaque donnée est optionnelle : absente, elle n'est pas servie. */
public data class FriendsOrderFacts(
    /** Le nom AFFICHÉ sur la ligne : le nom personnel, sinon le nom de profil, sinon le pseudo. */
    val name: String,
    /** Les jours de la série en cours ; zéro ou absent : pas de série. */
    val streakDays: Int? = null,
    val level: Int? = null,
    val rank: GloryRank? = null,
    /** V (5) à I (1) ; `null` pour le Mythe. */
    val division: Int? = null,
    val glory: Int? = null,
    /** La date de l'amitié. */
    val friendsSinceMillis: Long? = null,
    val circle: RelationLevel? = null,
    /** L'ami est EN LIGNE : l'état que la ligne affiche, pas la colonne brute. */
    val online: Boolean = false,
    val lastActiveAtMillis: Long? = null,
)

/**
 * Ce que la loi lit d'un ami de la liste, SANS rien demander : le nom que sa ligne montre, la série de notre
 * conversation directe et son cercle (les signaux de la liste), sa présence telle que la ligne l'affiche à [nowMillis]
 * (le point vert, jamais la colonne brute). Le niveau, le rang et l'ancienneté viennent de la liste d'amis servie
 * (`include=game`, `friendsSince`) : absents ici, leurs tris ne paraissent pas au menu.
 */
public fun FriendRequestUser.orderFacts(signals: FriendRowSignals, nowMillis: Long): FriendsOrderFacts = FriendsOrderFacts(
    name = resolvedName.ifBlank { username.ifBlank { "?" } },
    streakDays = signals.flameDays(id),
    circle = signals.levelOf(id),
    online = servedPresence()?.state(nowMillis) == PresenceState.ONLINE,
    lastActiveAtMillis = isoToEpochMillisOrNull(lastActiveAt),
)

/** L'en-tête d'un groupe de la liste classée. [wire] est la valeur des vecteurs partagés. */
public sealed interface FriendsOrderHeader {
    public val wire: String

    /** `A` … `Z`, ou `#`. */
    public data class Letter(val letter: String) : FriendsOrderHeader {
        override val wire: String get() = letter
    }

    public data class Circle(val level: RelationLevel) : FriendsOrderHeader {
        override val wire: String get() = level.wire
    }
}

/** Un groupe de la liste classée : son en-tête (`null` : pas d'en-tête) et ses lignes, dans l'ordre de la liste. */
public data class FriendsOrderGroup<T>(val header: FriendsOrderHeader?, val items: List<T>)

/**
 * LE CLASSEMENT DE MES AMIS (vue Amis v3, L1–L5, #22741) — MIROIR de `packages/shared/utils/friends-order.ts`, rejoué sur
 * `packages/shared/design/friends/friends-order-vectors.json` ; iso `FriendsOrder.swift` (iOS). La première puce du rail,
 * « Classer », ouvre sept tris :
 *
 * | tri | sa donnée | son sens naturel |
 * |---|---|---|
 * | `alphabet` (défaut) | le nom affiché | A → Z |
 * | `streak` | les jours de flamme d'une série en cours | les plus longs d'abord |
 * | `level` | le niveau | les plus hauts d'abord |
 * | `rank` | le rang de Gloire, puis la division, puis la Gloire | les plus hauts d'abord |
 * | `seniority` | la date de l'amitié | la plus ancienne d'abord |
 * | `circle` | le cercle | le plus proche d'abord : Sang, Proche, Ami, Connaissance |
 * | `activity` | la présence | en ligne d'abord, puis la dernière activité la plus récente |
 *
 * Un ami SANS la donnée du tri passe après les autres, dans les deux sens. Les égalités se départagent par le nom, dans
 * l'ordre de la langue, accents et casse repliés, les nombres lus comme des nombres ; deux homonymes gardent l'ordre
 * servi. « Inverser l'ordre » retourne la comparaison de la donnée, pas le départage par le nom ; sous l'alphabet, le nom
 * EST la donnée. Un tri dont la donnée n'est servie pour AUCUN ami ne paraît pas au menu. Rien n'est deviné : la loi ne
 * lit que ce qu'on lui remet.
 */
public object FriendsOrder {
    /** Les cercles d'un ami, du plus proche au moins proche : l'ordre du tri et de ses en-têtes. */
    public val CIRCLES: List<RelationLevel> =
        listOf(RelationLevel.BLOOD, RelationLevel.CLOSE, RelationLevel.FRIEND, RelationLevel.ACQUAINTANCE)

    /**
     * L'ami porte-t-il la donnée de ce tri ? Sans elle il passe après les autres. Sous l'alphabet, la donnée est un nom
     * qui commence par une lettre latine : ce qui se range sous « # » passe en dernier, comme dans l'index.
     */
    public fun hasDatum(facts: FriendsOrderFacts, key: FriendsOrderKey): Boolean = when (key) {
        FriendsOrderKey.ALPHABET -> AlphabetIndex.letterOf(facts.name) != AlphabetIndex.OTHER
        FriendsOrderKey.STREAK -> (facts.streakDays ?: 0) > 0
        FriendsOrderKey.LEVEL -> (facts.level ?: 0) >= 1
        FriendsOrderKey.RANK -> facts.rank != null
        FriendsOrderKey.SENIORITY -> facts.friendsSinceMillis != null
        FriendsOrderKey.CIRCLE -> circleIndex(facts.circle) != null
        FriendsOrderKey.ACTIVITY -> facts.online || facts.lastActiveAtMillis != null
    }

    /** Mes amis, classés. Le tri est stable : deux amis que rien ne départage gardent l'ordre servi. */
    public fun <T> ordered(
        friends: List<T>,
        choice: FriendsOrderChoice,
        locale: Locale = Locale.getDefault(),
        facts: (T) -> FriendsOrderFacts,
    ): List<T> {
        val names = AlphabetIndex.naturalOrder(locale)
        val direction = if (choice.reversed) -1 else 1
        val entries = friends.mapIndexed { served, friend ->
            val read = facts(friend)
            Entry(friend, served, read, hasDatum(read, choice.key))
        }
        return entries.sortedWith { a, b -> compare(a, b, choice.key, direction, names) }.map { it.friend }
    }

    /** Les tris du menu, dans son ordre : l'alphabet toujours, les autres dès qu'UN ami porte leur donnée. */
    public fun <T> available(friends: List<T>, facts: (T) -> FriendsOrderFacts): List<FriendsOrderKey> {
        val read = friends.map(facts)
        return FriendsOrderKey.entries.filter { key -> key == FriendsOrderKey.ALPHABET || read.any { hasDatum(it, key) } }
    }

    /** Le tri en vigueur : le choix gardé sur l'appareil si son tri paraît au menu, sinon l'alphabet de A à Z. */
    public fun resolve(stored: FriendsOrderChoice?, available: List<FriendsOrderKey>): FriendsOrderChoice =
        stored?.takeIf { it.key in available } ?: FriendsOrderChoice.Standard

    public fun sections(key: FriendsOrderKey): FriendsOrderSections = when (key) {
        FriendsOrderKey.ALPHABET -> FriendsOrderSections.LETTERS
        FriendsOrderKey.CIRCLE -> FriendsOrderSections.CIRCLES
        else -> FriendsOrderSections.NONE
    }

    /**
     * La liste DÉJÀ classée, découpée en groupes sous leurs en-têtes : la lettre sous l'alphabet, le cercle sous le
     * cercle, un seul groupe sans en-tête ailleurs. Un groupe est une suite de lignes voisines : l'ordre remis est gardé.
     */
    public fun <T> groups(ordered: List<T>, key: FriendsOrderKey, facts: (T) -> FriendsOrderFacts): List<FriendsOrderGroup<T>> {
        val shape = sections(key)
        val runs = ArrayList<Pair<FriendsOrderHeader?, MutableList<T>>>()
        for (friend in ordered) {
            val header = headerOf(facts(friend), shape)
            val last = runs.lastOrNull()
            if (last != null && last.first == header) last.second += friend else runs += header to mutableListOf(friend)
        }
        return runs.map { (header, items) -> FriendsOrderGroup(header, items) }
    }

    private class Entry<T>(val friend: T, val served: Int, val facts: FriendsOrderFacts, val has: Boolean)

    private fun <T> compare(a: Entry<T>, b: Entry<T>, key: FriendsOrderKey, direction: Int, names: Comparator<String>): Int {
        if (a.has != b.has) return if (a.has) -1 else 1
        val byName = names.compare(a.facts.name, b.facts.name)
        if (!a.has) return if (byName != 0) byName else a.served.compareTo(b.served)
        val byDatum = datum(a.facts, b.facts, key, direction, byName)
        if (byDatum != 0) return byDatum
        if (key != FriendsOrderKey.ALPHABET && byName != 0) return byName
        return a.served.compareTo(b.served)
    }

    /**
     * La comparaison de la donnée du tri, dans son sens naturel ([direction] 1) ou retournée (-1), entre deux amis qui
     * la portent tous les deux. Zéro : égalité, le nom départage.
     */
    private fun datum(a: FriendsOrderFacts, b: FriendsOrderFacts, key: FriendsOrderKey, direction: Int, byName: Int): Int = when (key) {
        FriendsOrderKey.ALPHABET -> {
            val letters = AlphabetIndex.letterOf(a.name).compareTo(AlphabetIndex.letterOf(b.name))
            direction * (if (letters != 0) letters else byName)
        }
        FriendsOrderKey.STREAK -> direction * (b.streakDays ?: 0).compareTo(a.streakDays ?: 0)
        FriendsOrderKey.LEVEL -> direction * (b.level ?: 0).compareTo(a.level ?: 0)
        FriendsOrderKey.RANK -> rank(a, b, direction)
        FriendsOrderKey.SENIORITY -> direction * (a.friendsSinceMillis ?: Long.MAX_VALUE).compareTo(b.friendsSinceMillis ?: Long.MAX_VALUE)
        FriendsOrderKey.CIRCLE ->
            direction * (circleIndex(a.circle) ?: CIRCLES.size).compareTo(circleIndex(b.circle) ?: CIRCLES.size)
        FriendsOrderKey.ACTIVITY -> {
            val classes = direction * activityClass(a).compareTo(activityClass(b))
            if (classes != 0 || a.online) classes
            else direction * (b.lastActiveAtMillis ?: Long.MIN_VALUE).compareTo(a.lastActiveAtMillis ?: Long.MIN_VALUE)
        }
    }

    /**
     * Le rang le plus haut d'abord ; à rang égal la division la plus haute (I avant V, le Mythe n'en a pas) ; à division
     * égale la Gloire la plus haute. Un ami dont la Gloire n'est pas servie passe après, dans les deux sens.
     */
    private fun rank(a: FriendsOrderFacts, b: FriendsOrderFacts, direction: Int): Int {
        val ranks = direction * (b.rank?.ordinal ?: -1).compareTo(a.rank?.ordinal ?: -1)
        if (ranks != 0) return ranks
        val divisions = direction * (a.division ?: 0).compareTo(b.division ?: 0)
        if (divisions != 0) return divisions
        val left = a.glory
        val right = b.glory
        return when {
            left != null && right != null -> direction * right.compareTo(left)
            left == null && right == null -> 0
            left != null -> -1
            else -> 1
        }
    }

    private fun activityClass(facts: FriendsOrderFacts): Int = if (facts.online) 0 else 1

    private fun circleIndex(level: RelationLevel?): Int? = CIRCLES.indexOf(level).takeIf { it >= 0 }

    private fun headerOf(facts: FriendsOrderFacts, sections: FriendsOrderSections): FriendsOrderHeader? = when (sections) {
        FriendsOrderSections.LETTERS -> FriendsOrderHeader.Letter(AlphabetIndex.letterOf(facts.name))
        FriendsOrderSections.CIRCLES -> facts.circle?.takeIf { circleIndex(it) != null }?.let(FriendsOrderHeader::Circle)
        FriendsOrderSections.NONE -> null
    }
}
