package me.meeshy.sdk.model.rail

/**
 * Une puce du rail de sections (planche `docs/product/vues-complexes-vue-finale.md`, #21605) : « Tout », ou une
 * section nommée par sa clé. C'est l'identité de la puce : le compte n'en fait pas partie, une puce reste la même
 * quand sa section grandit.
 */
sealed interface RailChoice<out K> {
    /** « Tout » : la première puce, l'état par défaut, toutes les sections section par section (loi 2). */
    data object All : RailChoice<Nothing>

    /** La puce d'une section : elle n'affiche que sa section (loi 3). */
    data class Section<K>(val key: K) : RailChoice<K>
}

/**
 * Une section telle que la liste la porte sous « Tout », dans l'ordre de la liste : sa clé, le nombre de lignes
 * qu'elle tient et si sa puce porte un compte (« Suggestions » n'en porte pas, loi 6). [tally] est le nombre que la
 * puce affiche : ses lignes, sauf quand une section groupe des lignes d'une autre nature sous un sous-titre qui porte
 * son propre compte (« Amis » compte ses amis, pas ses demandes « En attente », #22022).
 */
data class RailSection<K>(val key: K, val size: Int, val counted: Boolean = true, val tally: Int = size) {
    /** Le compte de la puce, le même nombre que celui du titre de section ; `null` = puce sans compte. */
    val count: Int? get() = if (counted) tally else null

    val isEmpty: Boolean get() = size <= 0
}

/**
 * Ce que l'hôte dessine : les puces des sections (après « Tout », dans l'ordre des sections) et la puce active.
 * Sans puce, aucun rail ne se pose et tout s'affiche comme sous « Tout ».
 */
data class SectionRailState<K>(val sections: List<RailSection<K>>, val active: RailChoice<K>) {
    /** Le rail se pose (loi 15 et décision du porteur : au moins trois sections non vides, hors recherche). */
    val showsRail: Boolean get() = sections.isNotEmpty()

    /** Ce qui n'appartient à aucune section (tuiles, cartes d'en-tête) ne paraît que sous « Tout » (loi 3). */
    val showsHeadContent: Boolean get() = active == RailChoice.All

    /** La section [key] se dessine : sous « Tout », ou quand sa puce est la puce active. */
    fun shows(key: K): Boolean = active == RailChoice.All || active == RailChoice.Section(key)
}

/**
 * **La règle du rail de sections**, pure et sans écran : quelles puces paraissent et laquelle est active. La sélection
 * appartient à l'hôte (loi 14), qui la garde au retour et la remet à « Tout » à une nouvelle ouverture (loi 10).
 *
 * - Une section vide n'a ni section ni puce (loi 7).
 * - Moins de [MIN_SECTIONS] sections non vides : pas de rail, tout s'affiche comme sous « Tout » (loi 15).
 * - Pendant une recherche, les résultats remplacent les sections et le rail disparaît ; la sélection gardée n'est pas
 *   touchée, effacer la recherche rend la puce d'avant (loi 9).
 * - La puce active dont la section se vide rend la main à « Tout ».
 */
object SectionRail {
    /** Le seuil d'une vue complexe : trois sections non vides au moins. */
    const val MIN_SECTIONS: Int = 3

    /** Les puces et la puce active pour les [sections] de la liste, la sélection gardée [selected] et la recherche. */
    fun <K> resolve(sections: List<RailSection<K>>, selected: RailChoice<K>, isSearching: Boolean): SectionRailState<K> {
        val present = sections.filterNot { it.isEmpty }
        if (isSearching || present.size < MIN_SECTIONS) return SectionRailState(emptyList(), RailChoice.All)
        val active: RailChoice<K> = when (selected) {
            RailChoice.All -> RailChoice.All
            is RailChoice.Section -> if (present.any { it.key == selected.key }) selected else RailChoice.All
        }
        return SectionRailState(present, active)
    }

    /**
     * La sélection que l'hôte doit garder : pendant une recherche, celle d'avant, intacte ; sinon la puce active
     * résolue, de sorte qu'une section vidée ne rappelle pas sa puce quand elle se remplit de nouveau.
     */
    fun <K> settle(sections: List<RailSection<K>>, selected: RailChoice<K>, isSearching: Boolean): RailChoice<K> =
        if (isSearching) selected else resolve(sections, selected, isSearching = false).active

    /**
     * La puce d'ouverture d'une vue (#22022) : une vue qui s'ouvre sur la section [opening] la rend active dès que
     * cette section a sa puce dans le rail. Renvoie la puce à poser maintenant, ou `null` tant qu'il faut attendre :
     * pendant une recherche, tant que la section est vide (chargement) ou que le rail ne se pose pas. L'hôte la pose
     * UNE fois, puis l'oublie ; un choix de l'utilisateur l'annule.
     */
    fun <K> opening(sections: List<RailSection<K>>, opening: K, isSearching: Boolean): RailChoice<K>? {
        if (isSearching) return null
        val wanted = RailChoice.Section(opening)
        return wanted.takeIf { resolve(sections, wanted, isSearching = false).active == it }
    }
}
