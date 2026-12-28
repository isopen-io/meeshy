package me.meeshy.ui.component.kit

import kotlin.math.abs

/**
 * Où le panneau d'ajout se pose : sous la barre de saisie, à la place du clavier ([Embedded]), ou en feuille sur une scène
 * ([Sheet]) (planche `panneau-d-ajout-vue-finale`, loi 1). Les deux sont le même panneau ; seule la feuille porte un titre.
 * Pendant iOS : `MeeshyAddPanelPresentation`.
 */
public enum class MeeshyAddPanelPresentation { Embedded, Sheet }

/** Les deux rangées de puces du panneau : les filtres en haut, les onglets en bas. */
public enum class MeeshyAddPanelRow { Filters, Tabs }

/**
 * **La loi du panneau d'ajout (K56)** : pure, sans écran. Lue par les trois plateformes depuis
 * `docs/product/kit/K56-MeeshyAddPanel.vectors.json`. Pendant iOS : `MeeshyAddPanelRule`.
 */
public object MeeshyAddPanelRule {

    /** Un seul onglet servi : la page seule, sans rangée d'onglets. */
    public fun showsTabRow(tabCount: Int): Boolean = tabCount >= 2

    /** L'onglet courant : celui que l'utilisateur a choisi s'il est encore servi, sinon le premier (aucun onglet mort). */
    public fun <T> current(chosen: T?, order: List<T>): T? = chosen?.takeIf { it in order } ?: order.firstOrNull()

    /**
     * Une page se construit si elle est courante, déjà visitée ou légère ; une page lourde ([defersMount]) se construit aussi
     * comme VOISINE de la courante, une fois le panneau posé ([settled]) : le balayage la trouve prête sans que l'ouverture
     * paie toutes les pages.
     */
    public fun <T> isMounted(
        tab: T,
        current: T?,
        visited: Set<T>,
        settled: Boolean,
        order: List<T>,
        defersMount: Boolean,
    ): Boolean = tab == current || tab in visited || !defersMount || (settled && isNeighbour(tab, current, order))

    /**
     * Le verbe de l'hôte se montre dès que l'hôte en passe un : en feuille (« Poser (3) ») comme sous la barre, quand le
     * panneau a pris la place du clavier et de sa touche d'envoi. L'hôte n'en passe que lorsqu'il y a quelque chose à valider.
     */
    @Suppress("UNUSED_PARAMETER")
    public fun showsVerb(presentation: MeeshyAddPanelPresentation, hasVerb: Boolean): Boolean = hasVerb

    /** Les rangées de contenu qui restent sous le champ de recherche quand il commence à s'ouvrir (#26246). */
    public const val ROWS_UNDER_SEARCH_DP: Float = 3f * 56f

    /**
     * La part ouverte du champ de recherche : rien à la hauteur d'ouverture du panneau, tout quand il a grandi de la hauteur
     * du champ. [hasText] : un texte écrit agit sur la liste, le champ reste donc entier à toute hauteur.
     */
    public fun searchReveal(panelHeight: Float, restingHeight: Float, bandHeight: Float, searchHeight: Float, hasText: Boolean): Float {
        if (hasText) return 1f
        val grown = panelHeight - maxOf(restingHeight, bandHeight + ROWS_UNDER_SEARCH_DP)
        if (searchHeight <= 0f) return if (grown > 0f) 1f else 0f
        return (grown / searchHeight).coerceIn(0f, 1f)
    }

    /** Le champ se touche et se lit une fois ouvert, et toujours tant qu'il tient la frappe. */
    public fun searchIsReachable(share: Float, isFocused: Boolean): Boolean = isFocused || share > 0.99f

    /** Seuls les ONGLETS font glisser leur pastille d'une puce à l'autre ; les filtres basculent sur place. */
    public fun selectionGlides(row: MeeshyAddPanelRow): Boolean = row == MeeshyAddPanelRow.Tabs

    private fun <T> isNeighbour(tab: T, current: T?, order: List<T>): Boolean {
        val here = order.indexOf(current ?: return false)
        val there = order.indexOf(tab)
        return here >= 0 && there >= 0 && abs(here - there) == 1
    }
}
