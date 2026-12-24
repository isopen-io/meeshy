import SwiftUI

// MARK: - Le vocabulaire du panneau

/// Où le panneau d'ajout se pose : sous la barre de saisie, à la place du
/// clavier, ou en feuille sur une scène (planche `panneau-d-ajout-vue-finale`,
/// loi 1). Les deux sont le même panneau ; seule la feuille porte un titre et
/// le verbe de l'hôte.
public nonisolated enum MeeshyAddPanelPresentation: String, Sendable, Equatable, CaseIterable {
    case embedded
    case sheet
}

/// **Un onglet du panneau d'ajout** : une puce du kit (K04) qui glisse dans la
/// rangée du bas, et la manière dont sa page se construit. `defersMount` : la
/// page est lourde (une feuille entière, une grille de milliers d'éléments) et
/// attend sa première visite, ou d'être la voisine d'un panneau posé.
public nonisolated struct MeeshyAddPanelTab<ID: Hashable & Sendable>: Identifiable, Equatable, Sendable {
    public let chip: MeeshyChip<ID>
    public let defersMount: Bool

    public var id: ID { chip.id }

    public init(id: ID,
                title: String,
                systemImage: String? = nil,
                accessibilityLabel: String? = nil,
                defersMount: Bool = false) {
        self.chip = MeeshyChip(id: id, title: title, systemImage: systemImage, accessibilityLabel: accessibilityLabel)
        self.defersMount = defersMount
    }
}

/// Les deux rangées de puces du panneau : les filtres en haut, les onglets en bas.
nonisolated enum MeeshyAddPanelRow: Sendable, Equatable, CaseIterable {
    case filters
    case tabs
}

// MARK: - La loi du panneau

/// **La loi du panneau d'ajout (K56)** : pure, sans écran. Lue par les trois
/// plateformes depuis `docs/product/kit/K56-MeeshyAddPanel.vectors.json`.
public nonisolated enum MeeshyAddPanelRule {

    /// Un seul onglet servi : la page seule, sans rangée d'onglets.
    public static func showsTabRow(tabCount: Int) -> Bool {
        tabCount >= 2
    }

    /// L'onglet courant : celui que l'utilisateur a choisi s'il est encore
    /// servi, sinon le premier (une porte qui se ferme ne laisse pas d'onglet mort).
    public static func current<ID: Hashable>(chosen: ID?, order: [ID]) -> ID? {
        guard let chosen, order.contains(chosen) else { return order.first }
        return chosen
    }

    /// Une page se construit si elle est courante, déjà visitée ou légère ; une
    /// page lourde se construit aussi comme VOISINE de la courante, une fois le
    /// panneau posé (`settled`) et AVANT tout balayage : une page construite
    /// pendant le défilement relançait la pagination, qui sautait un onglet.
    public static func isMounted<ID: Hashable>(_ tab: ID,
                                              current: ID?,
                                              visited: Set<ID>,
                                              settled: Bool,
                                              order: [ID],
                                              defersMount: Bool) -> Bool {
        tab == current || visited.contains(tab) || !defersMount
            || (settled && isNeighbour(tab, of: current, in: order))
    }

    /// Le verbe de l'hôte se montre dès que l'hôte en passe un : en feuille
    /// (« Poser (3) »), et sous la barre quand le panneau a pris la place du
    /// clavier et de sa touche d'envoi (« Envoyer (2) », #22700). L'hôte n'en
    /// passe que lorsqu'il y a quelque chose à valider.
    public static func showsVerb(presentation: MeeshyAddPanelPresentation, hasVerb: Bool) -> Bool {
        hasVerb
    }

    /// La part de l'espace d'origine que garde la marge sous les onglets : la
    /// rangée redescend de 40 % vers le bord bas (#23181).
    public static let tabRowLowering: CGFloat = 0.6

    /// Sous la rangée d'onglets : `tabRowLowering` de la part de la zone de
    /// l'indicateur d'accueil que le panneau recouvre, plus au moins la MOITIÉ
    /// d'une puce, jamais moins de `MeeshySpacing.xsPlus` (#23181). Sous la
    /// barre (34 pt recouverts, puce compacte de 28 pt) : 28,8 pt, la cible
    /// tactile (débord `verticalSlack` de 8 pt) finissant à 20,8 pt, au-dessus
    /// de l'indicateur (sommet vers 13 pt). En feuille, rien n'est recouvert :
    /// 8,4 pt.
    public static func tabRowBottomInset(chipHeight: CGFloat, safeAreaBottom: CGFloat) -> CGFloat {
        max(MeeshySpacing.xsPlus,
            tabRowLowering * (max(0, safeAreaBottom) + max(MeeshySpacing.xsPlus, chipHeight / 2)))
    }

    /// Ce que le panneau recouvre RÉELLEMENT de la zone de l'indicateur : sous la
    /// barre, il descend jusqu'au bas de la fenêtre et la recouvre toute ; en
    /// feuille, il s'arrête au-dessus. Sans fenêtre mesurable, rien.
    public static func homeIndicatorOverlap(panelMaxY: CGFloat, windowHeight: CGFloat,
                                            windowSafeBottom: CGFloat) -> CGFloat {
        guard windowHeight > 0, windowSafeBottom > 0 else { return 0 }
        return min(windowSafeBottom, max(0, panelMaxY - (windowHeight - windowSafeBottom)))
    }

    /// La bande des filtres avant sa première mesure : la capsule d'une puce et
    /// sa marge de part et d'autre (la rangée qui défile rend sa cible tactile
    /// dans son propre encombrement, `verticalSlack` compris).
    public static func filtersBandHeight(chipHeight: CGFloat) -> CGFloat {
        chipHeight + 2 * MeeshySpacing.xs
    }

    /// Ce que les pages laissent sous elles : l'indicateur d'accueil quand elles descendent jusqu'à lui, rien au-dessus
    /// des onglets.
    static func pageBottomInset(showsTabs: Bool, homeOverlap: CGFloat) -> CGFloat {
        showsTabs ? 0 : homeOverlap
    }

    /// Les filtres FLOTTENT sur le haut des pages : une page dont l'onglet en
    /// sert démarre sous la bande (son défilement passe dessous) ; les autres
    /// gardent leur haut. Entre la capsule des filtres et la page, `filtersGap` (#26168),
    /// dont la bande porte déjà `xs`.
    public static func pageTopInset(hasFilters: Bool, bandHeight: CGFloat) -> CGFloat {
        hasFilters ? max(0, bandHeight) + filtersGap - MeeshySpacing.xs : 0
    }

    /// L'espace net entre les filtres et la page.
    static let filtersGap: CGFloat = MeeshySpacing.md

    /// Les rangées de contenu qui restent sous le champ de recherche quand il commence à s'ouvrir (#26246).
    static let rowsUnderSearch: CGFloat = 3 * 56

    /// La part ouverte du champ de recherche : rien au repos, tout quand le panneau a grandi de la hauteur du champ.
    /// Un texte écrit le garde entier à toute hauteur : il agit sur la liste, il reste donc visible.
    public static func searchReveal(panelHeight: CGFloat, restingHeight: CGFloat, bandHeight: CGFloat,
                                    searchHeight: CGFloat, hasText: Bool) -> CGFloat {
        guard !hasText else { return 1 }
        let grown = panelHeight - max(restingHeight, bandHeight + rowsUnderSearch)
        guard searchHeight > 0 else { return grown > 0 ? 1 : 0 }
        return min(1, max(0, grown / searchHeight))
    }

    /// Le champ se touche et se lit une fois ouvert, et tant qu'il tient la frappe. Le désactiver alors, ne serait-ce
    /// qu'une image pendant que le panneau cède la place au clavier, lui retire le clavier que SwiftUI lui rend
    /// aussitôt : l'app se fige.
    static func searchIsReachable(share: CGFloat, isFocused: Bool) -> Bool {
        isFocused || share > 0.99
    }

    /// Seuls les ONGLETS font glisser leur pastille d'une puce à l'autre ; les
    /// filtres basculent sur place, comme toute rangée de puces du kit.
    static func selectionGlides(row: MeeshyAddPanelRow) -> Bool {
        row == .tabs
    }

    private static func isNeighbour<ID: Hashable>(_ tab: ID, of current: ID?, in order: [ID]) -> Bool {
        guard let current,
              let here = order.firstIndex(of: current),
              let there = order.firstIndex(of: tab) else { return false }
        return abs(here - there) == 1
    }
}
