package me.meeshy.sdk.model.reading.grouping

import java.time.Instant
import java.time.ZoneId
import kotlin.math.floor

/**
 * Ce que la loi lit d'un message : qui parle, si c'est un avis, et quand.
 *
 * [senderId] vide : expéditeur inconnu, jamais la même personne qu'un autre. [atMillis] est en
 * millisecondes depuis l'époque Unix ; `null` quand la date manque ou ne se lit pas — Android sait
 * poser un message sans date (envoi en attente, horodatage illisible), le TypeScript non : un
 * message sans date suit la suite qui le précède au lieu d'en ouvrir une fausse.
 */
data class GroupingTurn(
    val senderId: String,
    val isSystem: Boolean = false,
    val atMillis: Long? = null,
) {
    companion object {
        /**
         * L'identité unique que prennent tous les messages du lecteur : quel que soit l'identifiant que le
         * serveur ou l'envoi en attente a posé, ils sont de la même personne. Le premier caractère (NUL) ne
         * peut pas commencer un identifiant servi : elle ne se confond avec aucun auteur reçu.
         */
        const val VIEWER_AUTHOR: String = "\u0000viewer"

        /** Le message d'un fil vu par son lecteur : un envoi du lecteur porte [VIEWER_AUTHOR], un reçu son expéditeur (vide si inconnu). */
        fun of(senderId: String?, isOutgoing: Boolean, isSystem: Boolean, atMillis: Long?): GroupingTurn =
            GroupingTurn(if (isOutgoing) VIEWER_AUTHOR else senderId.orEmpty(), isSystem, atMillis)
    }
}

/** Pour chaque message d'un fil, du plus ancien au plus récent : ouvre-t-il une suite ([heads]), la ferme-t-il ([tails]) ? */
data class GroupBoundaries(
    val heads: List<Boolean>,
    val tails: List<Boolean>,
)

/**
 * LA RUPTURE DU REGROUPEMENT — le miroir Kotlin de `message-grouping.ts` (`packages/shared/utils/`),
 * le site UNIQUE de la loi sur Android (#25144, décision porteur 2026-12-20 : « un silence de
 * 3 minutes rompt le regroupement »). Vecteurs communs : `fixtures/reading-modes/message-grouping.vectors.json`,
 * rejoués par `MessageGroupingVectorsTest`.
 *
 * Deux messages voisins forment UNE suite quand TOUT ceci tient :
 *  1. aucun des deux n'est un avis SYSTÈME — un avis n'est pas une prise de parole : il porte l'arrivant
 *     pour auteur, et décider sur le seul expéditeur repliait la première vraie bulle d'un nouveau venu
 *     dans la suite de sa propre annonce ;
 *  2. même auteur IDENTIFIÉ — deux expéditeurs sans identifiant ne sont pas la même personne ;
 *  3. même JOUR du calendrier du lecteur — une suite ne traverse jamais minuit ;
 *  4. moins de [SILENCE_WINDOW_MILLIS] depuis le message PRÉCÉDENT — la fenêtre se mesure de voisin à
 *     voisin, jamais depuis la tête : des messages espacés de deux minutes restent UNE suite, quelle que
 *     soit sa durée totale. À 180 000 ms pile, le silence rompt (borne exclue).
 *
 * Un écart NÉGATIF (l'horloge du téléphone devance celle du serveur : un envoi en attente, daté
 * localement, suit un message daté par le serveur) ne rompt pas : c'est un décalage d'horloge, pas un
 * silence. Une date manquante saute les tests du jour et de la fenêtre.
 *
 * Le calendrier se dit de deux façons, une par lecteur de la loi : un [ZoneId] (le fuseau du téléphone,
 * `MessageGrouping`) ou un décalage UTC en minutes (la Rivière, les vecteurs).
 */
object MessageGroupingLaw {

    /** Le silence qui rompt une suite : trois minutes. */
    const val SILENCE_WINDOW_MILLIS: Long = 3L * 60L * 1000L

    private const val DAY_MILLIS: Double = 24.0 * 60.0 * 60.0 * 1000.0

    /** Le numéro du jour du calendrier du lecteur, décalé de [dayOffsetMinutes] par rapport à UTC (`dayIndexAt` du TypeScript). */
    fun dayIndexAt(atMillis: Long, dayOffsetMinutes: Double): Long =
        floor((atMillis + dayOffsetMinutes * 60.0 * 1000.0) / DAY_MILLIS).toLong()

    /**
     * Le JOUR étant déjà tranché par le calendrier de la plateforme : deux messages voisins appartiennent-ils
     * à la même suite ? ([earlier] précède [later].) Les trois autres conditions — avis système, auteur
     * identifié, silence — vivent ICI et nulle part ailleurs.
     */
    fun continuesWithinDay(earlier: GroupingTurn, later: GroupingTurn): Boolean {
        if (earlier.isSystem || later.isSystem) return false
        if (earlier.senderId.isEmpty() || earlier.senderId != later.senderId) return false
        val from = earlier.atMillis ?: return true
        val to = later.atMillis ?: return true
        return to - from < SILENCE_WINDOW_MILLIS
    }

    /** La loi ENTIÈRE, le jour se lisant par un décalage UTC (la Rivière, les vecteurs). */
    fun continuesGroup(earlier: GroupingTurn, later: GroupingTurn, dayOffsetMinutes: Double = 0.0): Boolean =
        sameDay(earlier, later) { dayIndexAt(it, dayOffsetMinutes) } && continuesWithinDay(earlier, later)

    /** La loi ENTIÈRE, le jour se lisant par le calendrier du fuseau [zone] du lecteur. */
    fun continuesGroup(earlier: GroupingTurn, later: GroupingTurn, zone: ZoneId): Boolean =
        sameDay(earlier, later) { Instant.ofEpochMilli(it).atZone(zone).toLocalDate().toEpochDay() } &&
            continuesWithinDay(earlier, later)

    /** Ouverture et fermeture des suites d'un fil (du plus ancien au plus récent), le jour lu par un décalage UTC. */
    fun groupBoundaries(turns: List<GroupingTurn>, dayOffsetMinutes: Double = 0.0): GroupBoundaries =
        boundariesOf(turns) { earlier, later -> continuesGroup(earlier, later, dayOffsetMinutes) }

    /** Ouverture et fermeture des suites d'un fil (du plus ancien au plus récent), le jour lu par le fuseau [zone]. */
    fun groupBoundaries(turns: List<GroupingTurn>, zone: ZoneId): GroupBoundaries =
        boundariesOf(turns) { earlier, later -> continuesGroup(earlier, later, zone) }

    /** Une date manquante d'un côté ou de l'autre : le jour ne se teste pas, le message suit la suite précédente. */
    private fun sameDay(earlier: GroupingTurn, later: GroupingTurn, dayOf: (Long) -> Long): Boolean {
        val from = earlier.atMillis ?: return true
        val to = later.atMillis ?: return true
        return dayOf(from) == dayOf(to)
    }

    private fun boundariesOf(turns: List<GroupingTurn>, continues: (GroupingTurn, GroupingTurn) -> Boolean): GroupBoundaries {
        val continuesAt = turns.indices.map { index -> index + 1 < turns.size && continues(turns[index], turns[index + 1]) }
        return GroupBoundaries(
            heads = turns.indices.map { index -> index == 0 || !continuesAt[index - 1] },
            tails = turns.indices.map { index -> !continuesAt[index] },
        )
    }
}
