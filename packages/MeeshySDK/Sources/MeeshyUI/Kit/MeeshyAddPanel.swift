import SwiftUI

/// Le verbe de l'hôte (« Poser (3) » en feuille, « Envoyer (2) » sous la
/// barre, quand le panneau a pris la place du clavier) : un titre déjà traduit
/// et l'action.
public struct MeeshyAddPanelVerb {
    public let title: String
    public let isEnabled: Bool
    /// `false` : le verbe s'efface et GARDE sa place, quand la page montre un instant le sien ; rien ne saute dessous.
    public let isShown: Bool
    /// L'identifiant d'accessibilité du bouton (recette, XCUITest).
    public let identifier: String?
    /// L'action qui se tient à côté du verbe, plus discrète ; `nil`, le verbe seul.
    public let companion: Companion?
    public let perform: () -> Void

    public init(title: String, isEnabled: Bool = true, isShown: Bool = true, identifier: String? = nil, companion: Companion? = nil,
                perform: @escaping () -> Void) {
        self.title = title
        self.isEnabled = isEnabled
        self.isShown = isShown
        self.identifier = identifier
        self.companion = companion
        self.perform = perform
    }

    /// Un second geste sur la même sélection : son mot court, son glyphe et ce qu'en dit VoiceOver.
    public struct Companion {
        public let title: String
        public let systemImage: String
        public let accessibilityLabel: String
        public let identifier: String?
        public let perform: () -> Void

        public init(title: String, systemImage: String, accessibilityLabel: String, identifier: String? = nil,
                    perform: @escaping () -> Void) {
            self.title = title
            self.systemImage = systemImage
            self.accessibilityLabel = accessibilityLabel
            self.identifier = identifier
            self.perform = perform
        }
    }
}

/// Les filtres qu'un onglet pose en haut du panneau : des puces K04 qu'il tient
/// (la sélection est la sienne, il l'applique dans `onChange`).
public struct MeeshyAddPanelFilters {
    public let chips: [MeeshyChip<String>]
    public let selection: Set<String>
    public let label: String
    public let mode: MeeshyChipRowMode
    public let onChange: (Set<String>, String) -> Void

    public init(chips: [MeeshyChip<String>],
                selection: Set<String>,
                label: String,
                mode: MeeshyChipRowMode = .single,
                onChange: @escaping (Set<String>, String) -> Void) {
        self.chips = chips
        self.selection = selection
        self.label = label
        self.mode = mode
        self.onChange = onChange
    }
}

/// **Le panneau d'ajout (K56)** — planche `panneau-d-ajout-vue-finale`, loi 1 :
/// UN panneau, deux présentations. Sous la barre de saisie, à la place du
/// clavier ; ou en feuille sur une scène, avec un titre et le verbe de l'hôte.
///
/// De haut en bas : l'en-tête de l'hôte (sa poignée), en feuille le titre, et
/// le verbe de l'hôte quand il en passe un, les filtres de l'onglet courant (K04), les pages qui se balayent
/// (`AdaptiveHorizontalPager`), avec la poignée de défilement rapide d'une liste
/// longue, puis la rangée des onglets EN BAS, en puces qui glissent (K04, rôle
/// onglets). Un seul onglet : la page seule.
///
/// Agnostique : l'hôte passe les onglets qu'il sert (une porte fermée n'a pas
/// d'onglet), les mots déjà traduits, les filtres et les repères de chaque
/// onglet, et construit les pages. Le panneau garde l'onglet courant et les
/// pages visitées ; une page lourde (`defersMount`) attend sa première visite,
/// ou d'être la voisine d'un panneau posé (`MeeshyAddPanelRule`).
///
/// L'hôte qui doit CHANGER l'onglet d'un panneau ouvert (le sticker de la
/// barre ouvre Stickers) passe `selection` : le panneau y écrit l'onglet
/// courant et suit ce que l'hôte y pose, sans changer d'identité — la
/// sélection, le défilement et la détente en cours survivent.
public struct MeeshyAddPanel<ID: Hashable & Sendable, Header: View, Page: View>: View {
    private let label: String
    private let tabsLabel: String
    private let tabs: [MeeshyAddPanelTab<ID>]
    /// Faux : la rangée d'onglets se retire, les pages restent montées (#26142).
    private let showsTabs: Bool
    private let presentation: MeeshyAddPanelPresentation
    private let title: String?
    private let verb: MeeshyAddPanelVerb?
    /// La croix au bout des filtres ; `nil`, le panneau posé se ferme par sa poignée.
    private let exit: MeeshyPanelExit?
    private let surface: MeeshyChipRowSurface
    private let tint: Color
    private let filters: [ID: MeeshyAddPanelFilters]
    /// La recherche des onglets qui savent chercher, et la hauteur posée sous laquelle son champ reste rangé.
    private let search: [ID: MeeshyAddPanelSearch]
    private let restingHeight: CGFloat
    private let marks: [ID: MeeshyAddPanelMarks]
    private let header: Header
    private let page: (ID) -> Page
    private let selection: Binding<ID?>?

    @State private var chosen: ID?
    @State private var visited: Set<ID> = []
    @State private var settled = false
    /// La hauteur de la bande des filtres, mesurée et gardée d'un onglet à l'autre.
    @State private var bandHeight = MeeshyAddPanelRule.filtersBandHeight(chipHeight: MeeshyChipRowSize.compact.height)
    /// Ce que le panneau recouvre de la zone de l'indicateur d'accueil.
    @State private var homeOverlap: CGFloat = 0
    @State private var searchHeight: CGFloat = 0
    @State private var searchFocused = false
    @State private var searchHold: CGFloat = 0

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    public init(label: String,
                tabsLabel: String,
                tabs: [MeeshyAddPanelTab<ID>],
                showsTabs: Bool = true,
                presentation: MeeshyAddPanelPresentation = .embedded,
                initialTab: ID? = nil,
                selection: Binding<ID?>? = nil,
                title: String? = nil,
                verb: MeeshyAddPanelVerb? = nil,
                exit: MeeshyPanelExit? = nil,
                surface: MeeshyChipRowSurface = .theme,
                tint: Color = MeeshyColors.brandPrimary,
                filters: [ID: MeeshyAddPanelFilters] = [:],
                search: [ID: MeeshyAddPanelSearch] = [:],
                restingHeight: CGFloat = 0,
                marks: [ID: MeeshyAddPanelMarks] = [:],
                @ViewBuilder header: () -> Header,
                @ViewBuilder page: @escaping (ID) -> Page) {
        assert(!label.isEmpty, "MeeshyAddPanel : le nom du panneau est obligatoire et non vide")
        self.label = label
        self.tabsLabel = tabsLabel
        self.tabs = tabs
        self.showsTabs = showsTabs
        self.presentation = presentation
        self.title = title
        self.verb = verb
        self.exit = exit
        self.surface = surface
        self.tint = tint
        self.filters = filters
        self.search = search
        self.restingHeight = restingHeight
        self.marks = marks
        self.header = header()
        self.page = page
        self.selection = selection
        _chosen = State(initialValue: selection?.wrappedValue ?? initialTab)
    }

    public var body: some View {
        MeeshyAddPanelColumn(restingHeight: restingHeight, filtersHeight: current.map(servesFilters) == true ? bandHeight : 0,
                             searchHeight: searchHeight, hold: searchHold) {
            VStack(spacing: 0) {
                header
                sheetBar
            }
            searchRow
            // Les filtres FLOTTENT sur le haut des pages (#23181) : déclarés d'abord, ils restent lus avant
            // la page par VoiceOver, et passent devant elle à l'écran.
            ZStack(alignment: .top) {
                filterRow
                    .zIndex(1)
                pager
                    .mask { pageFade }
                    .meeshyPanelScrollPulls()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .layoutValue(key: MeeshyAddPanelColumn.PartKey.self, value: .pages)
            VStack(spacing: 0) { tabRow }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { maxY in
            homeOverlap = Self.homeOverlap(panelMaxY: maxY)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
        .task {
            await Task.yield()
            settled = true
        }
        .adaptiveOnChange(of: holdsSearch) { _, holds in
            // Touché, le champ est déjà ouvert : il le reste d'un coup, avant que le panneau ne cède la place au clavier.
            guard !holds else { return searchHold = 1 }
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { searchHold = 0 }
        }
        .adaptiveOnChange(of: selection?.wrappedValue) { _, wanted in
            guard let wanted, order.contains(wanted) else { return }
            select(wanted, animated: true)
        }
    }

    // MARK: - L'état

    private var order: [ID] { tabs.map(\.id) }

    private var current: ID? { MeeshyAddPanelRule.current(chosen: chosen, order: order) }

    /// Sous la barre, la vue descend sous l'indicateur et y lit une zone sûre nulle : la part recouverte se
    /// mesure contre la FENÊTRE. Sans fenêtre (tests), rien.
    private static func homeOverlap(panelMaxY: CGFloat) -> CGFloat {
        guard let window = WindowMetrics.activeWindow else { return 0 }
        return MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: panelMaxY, windowHeight: window.bounds.height,
                                                       windowSafeBottom: window.safeAreaInsets.bottom)
    }

    private func servesFilters(_ tab: ID) -> Bool {
        !(filters[tab]?.chips.isEmpty ?? true)
    }

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    private func select(_ tab: ID, animated: Bool) {
        guard tab != current else { return }
        visited.insert(tab)
        if selection?.wrappedValue != tab { selection?.wrappedValue = tab }
        guard animated else {
            chosen = tab
            return
        }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { chosen = tab }
    }

    // MARK: - Le titre (en feuille) et le verbe

    @ViewBuilder
    private var sheetBar: some View {
        let showsVerb = MeeshyAddPanelRule.showsVerb(presentation: presentation, hasVerb: verb != nil)
        let showsTitle = presentation == .sheet && title != nil
        if showsTitle || showsVerb {
            HStack(spacing: MeeshySpacing.sm) {
                if showsTitle, let title {
                    Text(title)
                        .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                }
                Spacer(minLength: MeeshySpacing.sm)
                if showsVerb, let companion = verb?.companion {
                    MeeshyButton(companion.title, systemImage: companion.systemImage, kind: .tinted, size: .s36,
                                 tint: tint, action: companion.perform)
                        .accessibilityLabel(companion.accessibilityLabel)
                        .accessibilityIdentifier(companion.identifier ?? "")
                        .transition(.opacity)
                }
                if showsVerb, let verb {
                    MeeshyButton(verb.title, kind: .primary, size: .s36, tint: tint, action: verb.perform)
                        .disabled(!verb.isEnabled || !verb.isShown)
                        .opacity(verb.isShown ? 1 : 0)
                        .accessibilityHidden(!verb.isShown)
                        .accessibilityIdentifier(verb.identifier ?? "")
                        // Clavier matériel : Retour valide, le champ n'ayant plus le focus.
                        .keyboardShortcut(.defaultAction)
                        .transition(.opacity)
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, presentation == .sheet ? MeeshySpacing.sm : MeeshySpacing.xs)
        }
    }

    // MARK: - En haut : la recherche, puis les filtres de l'onglet

    /// Un texte écrit agit sur la liste, un champ tenu reçoit la frappe : l'un et l'autre gardent le champ entier.
    private var holdsSearch: Bool {
        guard let served = current.flatMap({ search[$0] }) else { return false }
        return searchFocused || !served.text.wrappedValue.isEmpty
    }

    @ViewBuilder
    private var searchRow: some View {
        if let tab = current, let served = search[tab] {
            MeeshyAddPanelSearchField(search: served, surface: surface, height: $searchHeight, isFocused: $searchFocused)
                .id(tab)
                .layoutValue(key: MeeshyAddPanelColumn.PartKey.self, value: .search)
        }
    }


    /// Une rangée PAR onglet (`.id(tab)`) : les cellules de puce sont égales sur leur seule apparence,
    /// donc une rangée partagée gardait le relais de l'onglet précédent pour une puce de même
    /// identifiant et de même titre — « Contacts » de Contact filtrait Récents (#22494).
    @ViewBuilder
    private var filterRow: some View {
        if let tab = current, let served = filters[tab], !served.chips.isEmpty {
            HStack(spacing: 0) {
                MeeshyChipRow(served.chips, selection: served.selection, label: served.label, mode: served.mode,
                              layout: .scroll, semantics: .choice, surface: surface, size: .compact,
                              inset: MeeshySpacing.md, onChange: served.onChange)
                    .glidingSelection(MeeshyAddPanelRule.selectionGlides(row: .filters))
                    .id(tab)
                    .padding(.vertical, MeeshySpacing.xs)
                if let exit { MeeshyPanelExitButton(exit).transition(.opacity) }
            }
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
                .meeshyPanelTitleHandle()
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { bandHeight = $0 }
        }
    }

    /// Un seul fond, celui de l'hôte, porte le titre, les filtres et les pages (#26168) : une page qui passe
    /// sous les filtres s'efface au lieu de rencontrer une seconde matière. Elle a fini de s'effacer AVANT leur bande :
    /// un fondu étalé dessous laissait lire un sticker à travers un filtre.
    private var pageFade: some View {
        let filtered = current.map(servesFilters) ?? false
        return VStack(spacing: 0) {
            Color.black.opacity(filtered ? 0 : 1)
                .frame(height: bandHeight)
            LinearGradient(colors: [.black.opacity(filtered ? 0 : 1), .black], startPoint: .top, endPoint: .bottom)
                .frame(height: MeeshyAddPanelRule.pageTopInset(hasFilters: true, bandHeight: bandHeight) - bandHeight)
            Color.black
            if pageBottomInset > 0 {
                LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                    .frame(height: MeeshySpacing.lg)
                Color.clear.frame(height: pageBottomInset)
            }
        }
    }

    private var pageBottomInset: CGFloat {
        MeeshyAddPanelRule.pageBottomInset(showsTabs: showsTabs, homeOverlap: homeOverlap)
    }

    // MARK: - Au milieu : les pages qui se balayent

    @ViewBuilder
    private var pager: some View {
        if !tabs.isEmpty {
            AdaptiveHorizontalPager(items: pages, currentPageID: pageSelection, fillVertical: false,
                                    paging: .selection) { _, item in
                HStack(spacing: 0) {
                    mountedPage(item.tab)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    scroller(for: item.tab)
                }
                // Chaque PAGE démarre sous la bande des filtres, et la poignée avec elle ; posée sur la page et
                // non sur le pager, la marge atteint le défilement de la page, qui passe dessous.
                .safeAreaInset(edge: .top, spacing: 0) {
                    Color.clear
                        .frame(height: MeeshyAddPanelRule.pageTopInset(hasFilters: servesFilters(item.tab),
                                                                        bandHeight: bandHeight))
                        .accessibilityHidden(true)
                }
                // La dernière ligne d'une longue liste remonte au-dessus du fondu du bas.
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    Color.clear
                        .frame(height: pageBottomInset > 0 ? MeeshySpacing.lg : 0)
                        .accessibilityHidden(true)
                }
            }
            // Le pager s'arrête au-dessus de l'indicateur d'accueil : sa collection le retire à sa propre hauteur sans
            // réduire la page, qui se retrouvait centrée, donc trop haute de la moitié (#26237).
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.bottom, pageBottomInset)
        }
    }

    private var pages: [MeeshyAddPanelPage<ID>] {
        tabs.map { MeeshyAddPanelPage(tab: $0.id) }
    }

    /// Le pager suit une clé texte ; le balayage qui se pose choisit l'onglet.
    private var pageSelection: Binding<String?> {
        Binding(
            get: { current.map(MeeshyAddPanelPage<ID>.key) },
            set: { key in
                guard let tab = order.first(where: { MeeshyAddPanelPage<ID>.key($0) == key }) else { return }
                select(tab, animated: false)
            }
        )
    }

    @ViewBuilder
    private func mountedPage(_ tab: ID) -> some View {
        let defers = tabs.first(where: { $0.id == tab })?.defersMount ?? false
        if MeeshyAddPanelRule.isMounted(tab, current: current, visited: visited, settled: settled, order: order,
                                        defersMount: defers) {
            page(tab)
        } else {
            Color.clear
        }
    }

    /// La poignée vit dans une MARGE réservée à droite de la page (écran P2) :
    /// elle ne chevauche ni tuile, ni pastille, ni bouton, et la marge est là
    /// dès que l'onglet sert des repères — même avant qu'ils arrivent —, pour
    /// que la page ne se relaie pas sous le doigt.
    @ViewBuilder
    private func scroller(for tab: ID) -> some View {
        if let served = marks[tab] {
            MeeshyAddPanelScroller(marks: served, tint: tint)
                .padding(.vertical, MeeshySpacing.sm)
                .frame(width: MeeshyAddPanelScrollRule.touchWidth)
        }
    }

    // MARK: - En bas : les onglets

    @ViewBuilder
    private var tabRow: some View {
        if showsTabs, MeeshyAddPanelRule.showsTabRow(tabCount: tabs.count), let tab = current {
            MeeshyChipRow(tabs.map(\.chip), selection: [tab], label: tabsLabel, mode: .single, layout: .scroll,
                          semantics: .tabs, surface: surface, size: .compact, inset: MeeshySpacing.md,
                          onChange: { _, tapped in select(tapped, animated: true) })
                .glidingSelection(MeeshyAddPanelRule.selectionGlides(row: .tabs))
                .padding(.top, MeeshySpacing.xsPlus)
                .padding(.bottom, MeeshyAddPanelRule.tabRowBottomInset(chipHeight: MeeshyChipRowSize.compact.height,
                                                                       safeAreaBottom: homeOverlap))
        }
    }
}

public extension MeeshyAddPanel where Header == EmptyView {
    init(label: String,
         tabsLabel: String,
         tabs: [MeeshyAddPanelTab<ID>],
         showsTabs: Bool = true,
         presentation: MeeshyAddPanelPresentation = .embedded,
         initialTab: ID? = nil,
         selection: Binding<ID?>? = nil,
         title: String? = nil,
         verb: MeeshyAddPanelVerb? = nil,
         surface: MeeshyChipRowSurface = .theme,
         tint: Color = MeeshyColors.brandPrimary,
         filters: [ID: MeeshyAddPanelFilters] = [:],
         marks: [ID: MeeshyAddPanelMarks] = [:],
         @ViewBuilder page: @escaping (ID) -> Page) {
        self.init(label: label, tabsLabel: tabsLabel, tabs: tabs, showsTabs: showsTabs, presentation: presentation, initialTab: initialTab,
                  selection: selection, title: title, verb: verb, surface: surface, tint: tint, filters: filters, marks: marks,
                  header: { EmptyView() }, page: page)
    }
}

/// Une page du pager : l'onglet et sa clé texte, que lit `AdaptiveHorizontalPager`.
nonisolated struct MeeshyAddPanelPage<ID: Hashable & Sendable>: Identifiable {
    let tab: ID

    var id: String { Self.key(tab) }

    static func key(_ tab: ID) -> String {
        String(reflecting: tab)
    }
}
