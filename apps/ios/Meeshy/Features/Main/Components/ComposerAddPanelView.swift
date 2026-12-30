import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que l'hôte branche sur le panneau d'ajout** (#22700) : chaque page
/// n'existe que si l'hôte sait la servir. `wired` dit les portes câblées ; le
/// panneau les croise avec la graine (`ComposerAttachmentOffer.served(by:)`).
struct ComposerAddPanelWiring {
    var wired: ComposerAttachmentOffer
    var stickers: StickerSheetDestination?
    var stickerState: ComposerStickerDrawerState?
    var onStickerPicked: () -> Void = {}
    var emoji: ((String) -> Void)?
    /// Les puces « Récents · catégories » et la poignée de l'onglet Emoji (écran P5, #22112).
    var emojiState: ComposerEmojiDrawerState?
    var inline: ComposerDrawerInlinePages?
    /// La porte d'un onglet qui ouvre la feuille ou le sélecteur d'aujourd'hui.
    var door: (ComposerDrawerTab) -> Void = { _ in }
    /// Le filtre de la grille des médias et sa puce ; sans relais, pas de rangée.
    var mediaFilter: RecentMediaFilter = .all
    var onMediaFilter: ((RecentMediaFilter) -> Void)?
    /// Un hôte sans barre (la scène) reçoit ici les médias des récents que
    /// son verbe valide (« Poser (n) ») ; `nil`, pas d'onglet Récents.
    var recentPick: ((RecentMediaPick) -> Void)?
    /// Un hôte sans barre (la scène) reçoit ici les fichiers de Meeshy et du Kernel (#23019) ; ils sont à lui.
    var onAdd: (([URL]) -> Void)?
    /// Récents en sections (écran P1, #22446) ; `nil`, Récents reste la grille des médias.
    var recents: ComposerRecentsWiring?
    /// Les collections et la poignée de la Galerie (écran P2, #22445) ; `nil`, les puces fixes seules.
    var gallery: ComposerGalleryWiring?
    /// Les fichiers déjà passés par Meeshy (écran P3, #22447) ; `nil`, l'onglet Meeshy ne les montre pas.
    var files: ComposerFilesWiring?
    /// Les puces de l'onglet Meeshy, fichiers et espace (écrans P3–P4, #22448, #23087) ; `nil`, pas de rangée.
    var meeshy: ComposerMeeshyWiring?
    /// Les puces de l'onglet Contact (écran P5, #22494) ; `nil`, la liste du carnet seule.
    var contacts: ComposerContactsWiring?
    /// Où les recherches des onglets s'écrivent (#26246) ; `nil`, aucun champ.
    var searching: Binding<ComposerDrawerSelection>?

    /// La grille des médias vit sur la Galerie dès que l'hôte l'alimente : l'onglet
    /// Récents n'est plus servi (#23181, avant : décision 9 de `panneau-d-ajout-vue-finale.md`).
    var galleryIsGrid: Bool { wired.recentMediaStrip }
}

/// **Ce que l'hôte sert de Récents en sections** (#22446) : les types qu'il
/// sait ajouter, rangés par l'usage, et la puce qui n'en montre qu'un.
struct ComposerRecentsWiring {
    var sectors: [ComposerRecentsSector]
    var focus: ComposerRecentsSector?
    var onFocus: (ComposerRecentsSector?) -> Void
    var sources = ComposerRecentsSources()
}

extension ComposerAddPanelWiring {
    /// **Ce qu'une scène branche** : la feuille des stickers, l'emoji posé
    /// comme un sticker, la photothèque et les fichiers par leurs portes.
    ///
    /// Avec `recent`, la grille des récents choisit et « Poser (n) » pose
    /// (écran C1). Avec `add`, l'onglet Meeshy et My Kernel se servent en ligne
    /// (`servingSceneSources`, écran C2) ; sans lui, Meeshy n'est que la porte des
    /// fichiers et My Kernel reste absent (loi 3). La scène sait poser un sticker PAR SA RÉFÉRENCE (#23147) : la
    /// feuille y sert les packs installés.
    static func scene(pose: @escaping (StickerSheetChoice) -> Void,
                      open: @escaping (ComposerMediaIntake) -> Void,
                      recent: ((RecentMediaPick) -> Void)? = nil,
                      add: (([URL]) -> Void)? = nil) -> ComposerAddPanelWiring {
        ComposerAddPanelWiring(
            wired: ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: recent != nil, file: true, sources: false,
                                           contact: false, poll: false, location: false, emoji: true, sticker: true),
            stickers: StickerSheetDestination(diesCut: false, posesSceneLinks: true) { pose($0) }
                .receivingReferences { pose(.reference($0)) },
            emoji: { pose(.emoji($0)) },
            door: { tab in if let source = sceneSource(for: tab) { open(source) } },
            recentPick: recent,
            onAdd: add
        )
    }

    /// **La feuille d'une scène montre ses médias EN LIGNE** (écran C1,
    /// #22454) : Récents en sections, la Galerie en grille avec ses albums et
    /// « Poser (n) ». Sans relais des récents, rien ne change : l'onglet
    /// Galerie garde sa porte.
    func servingSceneGrid(head: RecentMediaStripModel, gallery: ComposerGalleryIndex,
                          selection: Binding<ComposerDrawerSelection>) -> ComposerAddPanelWiring {
        guard let recentPick else { return self }
        var served = self
        served.recents = .sheet(offer: wired, selection: selection,
                                sources: ComposerRecentsSources(media: head, plain: recentPick, stickers: stickers,
                                                                onStickerPicked: onStickerPicked))
        served.gallery = .bar(index: gallery, selection: selection)
        return served
    }

    /// La source qu'ouvre la porte d'un onglet de la scène.
    static func sceneSource(for tab: ComposerDrawerTab) -> ComposerMediaIntake? {
        switch tab {
        case .gallery: return .photoLibrary
        case .meeshy: return .files
        case .recents, .stickers, .poll, .location, .contact, .emoji, .kernel: return nil
        }
    }
}

/// **Le panneau d'ajout de l'app : UN composant, deux montages** (#22700,
/// décision 6 de `panneau-d-ajout-vue-finale.md`). Sous la barre (`.embedded`,
/// la poignée en tête, redimensionnable) ou en feuille autonome (`.sheet`,
/// titre et verbe de l'hôte) : la même vue, la même graine, les mêmes pages.
struct ComposerAddPanelView<Header: View, Recents: View>: View {
    let seed: ComposerAddPanelSeed
    let wiring: ComposerAddPanelWiring
    var presentation: MeeshyAddPanelPresentation = .embedded
    var title: String?
    var verb: MeeshyAddPanelVerb?
    @Binding var selection: ComposerDrawerTab?
    var surface: MeeshyChipRowSurface = .theme
    var tint: Color = MeeshyColors.brandPrimary
    var accentHex: String = MeeshyColors.brandPrimaryHex
    var isDark = false
    /// L'onglet courant prend toute la fenêtre (#24358, #26142) : la rangée d'onglets se retire, les pages restent montées.
    var isWhole = false
    /// La hauteur posée : le champ de recherche ne s'ouvre qu'au-dessus.
    var restingHeight: CGFloat = 0
    /// Ce que l'hôte tient déjà : la sélection se cumule entre sources jusqu'au plafond (loi 4).
    var attached = 0
    let onClosePanel: () -> Void
    @ViewBuilder let header: () -> Header
    /// La grille des médias, que seul l'hôte sait alimenter : sur Récents, ou
    /// sur la Galerie quand Récents est en sections (`galleryIsGrid`).
    @ViewBuilder let recents: () -> Recents
    /// L'onglet quitté pour le courant : « Sortir » d'une page (My Kernel) y revient (#23117).
    @State private var previousTab: ComposerDrawerTab?
    /// L'onglet retenu ouvert sur demande reste là tant que le panneau est ouvert.
    @State private var askedTab: ComposerDrawerTab?
    /// Ce que My Kernel montre d'abord, quand « Ouvrir » y mène (#22948).
    @State private var kernelOpening = KernelHomeOpening()
    @Environment(\.composerPanelFieldFocus) private var panelFieldFocus

    /// Les onglets servis : offerts par la graine ET câblés par l'hôte.
    static func tabs(seed: ComposerAddPanelSeed, wired: ComposerAttachmentOffer,
                     asking: ComposerDrawerTab? = nil) -> [ComposerDrawerTab] {
        ComposerDrawerTabs.tabs(offer: seed.offer.served(by: wired), asking: asking)
    }

    /// Les puces en haut du panneau, par onglet : celles de Stickers, celles
    /// des sections de Récents, et celles de la grille des médias (sur Récents,
    /// ou sur la Galerie quand Récents est en sections) quand l'hôte en tient le filtre.
    static func filters(tabs: [ComposerDrawerTab], wiring: ComposerAddPanelWiring,
                        stickers: ComposerStickerDrawerState?) -> [ComposerDrawerTab: MeeshyAddPanelFilters] {
        var filters: [ComposerDrawerTab: MeeshyAddPanelFilters] = [:]
        if let stickers { filters[.stickers] = stickers.filters }
        if tabs.contains(.emoji), wiring.emoji != nil, let emoji = wiring.emojiState { filters[.emoji] = emoji.filters }
        if tabs.contains(.recents), let recents = wiring.recents, !recents.sectors.isEmpty {
            filters[.recents] = sectorFilters(recents)
        }
        if tabs.contains(.meeshy), let meeshy = served(wiring.meeshy, wiring: wiring) {
            filters[.meeshy] = meeshy.filters(files: wiring.files != nil) { wiring.door(.meeshy) }
        }
        if tabs.contains(.contact), wiring.inline?.page(.contact) != nil, let contacts = wiring.contacts {
            filters[.contact] = contacts.filters
        }
        let mediaTab: ComposerDrawerTab = .gallery
        let mediaGridServed = wiring.galleryIsGrid
        if tabs.contains(mediaTab), mediaGridServed, let choose = wiring.onMediaFilter {
            let gallery = mediaTab == .gallery ? wiring.gallery : nil
            let collections = gallery?.collections ?? []
            filters[mediaTab] = MeeshyAddPanelFilters(
                chips: RecentMediaFilter.allCases.map { MeeshyChip(id: $0.rawValue, title: $0.label) }
                    + collections.map { MeeshyChip(id: $0.chipId, title: $0.title) },
                selection: [gallery?.collection?.chipId ?? wiring.mediaFilter.rawValue],
                label: RecentMediaFilter.rowLabel
            ) { _, tapped in
                if let collection = ComposerGalleryCollection.chosen(chipId: tapped, among: collections) {
                    gallery?.onCollection(collection)
                    return
                }
                gallery?.onCollection(nil)
                choose(RecentMediaFilter.initial(tapped))
            }
        }
        for tab in [ComposerDrawerTab.stickers, .emoji] {
            guard let query = ComposerDrawerSelection.query(tab, in: wiring.searching) else { continue }
            filters[tab] = filters[tab]?.searched(query)
        }
        return filters
    }

    /// La recherche des onglets qui savent chercher (#26246) : ni Sondage, ni Galerie.
    static func search(tabs: [ComposerDrawerTab], wiring: ComposerAddPanelWiring,
                       onFocusChange: ((Bool) -> Void)?) -> [ComposerDrawerTab: MeeshyAddPanelSearch] {
        guard let selection = wiring.searching else { return [:] }
        var search: [ComposerDrawerTab: MeeshyAddPanelSearch] = [:]
        for tab in tabs where selection.wrappedValue.isSearchable(tab) {
            guard let prompt = searchPrompt(tab, wiring: wiring) else { continue }
            search[tab] = ComposerDrawerSelection.search(tab, prompt: prompt, in: selection, onFocusChange: onFocusChange)
        }
        return search
    }

    /// L'invite du champ d'un onglet ; `nil` : rien ne s'y cherche (Sondage, Galerie, un onglet-porte).
    static func searchPrompt(_ tab: ComposerDrawerTab, wiring: ComposerAddPanelWiring) -> String? {
        switch tab {
        case .contact where wiring.contacts != nil:
            return String(localized: "contacts.list.search-placeholder", defaultValue: "Rechercher un contact", bundle: .main)
        case .stickers where wiring.stickers != nil:
            return wiring.stickerState.map { StickerFlatHostSearch.prompt(for: $0.chip) }
        case .emoji where wiring.emoji != nil && wiring.emojiState != nil:
            return String(localized: "emoji.search", defaultValue: "Rechercher un emoji", bundle: .main)
        case .location where wiring.inline?.page(.location) != nil:
            return String(localized: "location.search-placeholder", defaultValue: "Rechercher un lieu…", bundle: .main)
        case .meeshy:
            return served(wiring.meeshy, wiring: wiring)?.shown(files: wiring.files != nil)?.searchPrompt
        case .kernel where wiring.inline?.page(.kernel) != nil:
            return KernelSearch.prompt
        case .recents, .gallery, .poll, .contact, .stickers, .emoji, .location, .kernel:
            return nil
        }
    }

    /// La poignée de défilement rapide par mois, sur la Galerie qui porte la grille.
    static func marks(tabs: [ComposerDrawerTab], wiring: ComposerAddPanelWiring) -> [ComposerDrawerTab: MeeshyAddPanelMarks] {
        guard tabs.contains(.gallery), wiring.galleryIsGrid, let gallery = wiring.gallery else { return [:] }
        let byId = Dictionary(gallery.marks.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return [.gallery: MeeshyAddPanelMarks(
            marks: gallery.marks.map { MeeshyAddPanelMark(id: $0.id, label: $0.label, section: $0.year) },
            current: gallery.shownMark,
            label: String(localized: "composer.gallery.marks", defaultValue: "Défiler par date", bundle: .main)
        ) { mark in if let jumped = byId[mark.id] { gallery.onMark(jumped) } }]
    }

    /// « Tout » puis un secteur par section servie ; une puce n'en montre qu'un.
    private static func sectorFilters(_ recents: ComposerRecentsWiring) -> MeeshyAddPanelFilters {
        let all = MeeshyChip(id: ComposerRecentsSector.allChipId, title: ComposerRecentsSector.allChipLabel)
        return MeeshyAddPanelFilters(
            chips: [all] + recents.sectors.map { MeeshyChip(id: $0.rawValue, title: $0.label) },
            selection: [recents.focus?.rawValue ?? ComposerRecentsSector.allChipId],
            label: ComposerRecentsSector.rowLabel
        ) { _, tapped in recents.onFocus(ComposerRecentsSector(rawValue: tapped)) }
    }

    /// L'onglet Meeshy tel que le panneau le sert : les puces de l'espace seulement quand l'hôte en sert la page en
    /// ligne (loi 3), et rien quand il ne reste ni fichier ni espace.
    static func served(_ meeshy: ComposerMeeshyWiring?, wiring: ComposerAddPanelWiring) -> ComposerMeeshyWiring? {
        guard var meeshy else { return nil }
        if wiring.inline?.page(.meeshy) == nil { meeshy.space = [] }
        return wiring.files == nil && meeshy.space.isEmpty ? nil : meeshy
    }

    /// La porte que le panneau remet à ses pages en ligne (#23118) : seulement chez un hôte qui sert les Fichiers,
    /// pour qu'aucune page ne montre « Parcourir les fichiers » sans effet.
    static func filesDoor(seed: ComposerAddPanelSeed, wiring: ComposerAddPanelWiring) -> ((ComposerDrawerTab) -> Void)? {
        seed.offer.served(by: wiring.wired).file ? wiring.door : nil
    }

    var body: some View {
        let tabs = Self.tabs(seed: seed, wired: wiring.wired, asking: ComposerDrawerTabs.asked(selection) ?? askedTab)
        ComposerStickerShelfServing(state: tabs.contains(.stickers) ? wiring.stickerState : nil) { stickers in
            let filters = Self.filters(tabs: tabs, wiring: wiring, stickers: stickers)
            let band = galleryBand(tabs: tabs)
            MeeshyAddPanel(
                label: String(localized: "composer.a11y.attachCarousel", defaultValue: "Types de pièces jointes", bundle: .main),
                tabsLabel: String(localized: "composer.a11y.drawerTabs", defaultValue: "Onglets du tiroir", bundle: .main),
                tabs: tabs.map(\.panelTab),
                showsTabs: !isWhole,
                presentation: presentation,
                initialTab: seed.openingTab(among: tabs),
                selection: $selection,
                title: title,
                verb: isWhole && band != nil ? nil : verb,
                exit: isWhole ? wholeExit : nil,
                surface: surface,
                tint: tint,
                filters: filters,
                search: Self.search(tabs: tabs, wiring: wiring, onFocusChange: panelFieldFocus),
                restingHeight: restingHeight,
                marks: Self.marks(tabs: tabs, wiring: wiring)
                    .merging(tabs.contains(.emoji) && query(.emoji)?.isSearching != true ? wiring.emojiState?.marks.map { [.emoji: $0] } ?? [:] : [:]) { $1 },
                header: { panelHeader(tabs: tabs, filters: filters, band: band) }
            ) { tab in
                page(tab, stickers: stickers, tabs: tabs)
                    .environment(\.composerPanelQuery, query(tab))
                    .environment(\.kernelOpensOn, kernelOpening)
                    .onAppear { ContentOpenTrace.shared.noteShown(.panel) }
            }
        }
        .adaptiveOnChange(of: selection) { old, new in
            previousTab = old ?? seed.openingTab(among: tabs)
            if new != .kernel { kernelOpening = KernelHomeOpening() }
            if let asked = ComposerDrawerTabs.asked(new) { askedTab = asked }
        }
        .background {
            if tabs.contains(.kernel), wiring.inline?.page(.kernel) != nil {
                KernelInlineHostProbe { chip in
                    kernelOpening = kernelOpening.asking(for: chip)
                    selection = .kernel
                }
            }
        }
        .environment(\.composerPanelTint, tint)
    }

    /// En plein écran, la même croix sur chaque onglet : au bout des filtres, ou du titre quand il n'y en a pas.
    private var wholeExit: MeeshyPanelExit {
        MeeshyPanelExit(label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main), perform: onClosePanel)
    }

    /// L'en-tête de l'hôte, puis sur la Galerie qui porte la grille la bande de
    /// recherche, de densité et de sélection, juste au-dessus des puces (#25154).
    @ViewBuilder
    private func panelHeader(tabs: [ComposerDrawerTab], filters: [ComposerDrawerTab: MeeshyAddPanelFilters],
                             band: RecentMediaGridBandWiring?) -> some View {
        header()
        let shown = selection ?? seed.openingTab(among: tabs)
        if let title = ComposerWholeGallery.title(of: shown, whole: isWhole,
                                                  hasFilters: shown.map { filters[$0] != nil } ?? false) {
            Text(title)
                .lineLimit(1)
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .frame(maxWidth: .infinity, minHeight: 44)
                .overlay(alignment: .trailing) { MeeshyPanelExitButton(wholeExit) }
                .contentShape(Rectangle())
                .meeshyPanelTitleHandle()
                .accessibilityAddTraits(.isHeader)
                .transition(.opacity)
        }
        if let band {
            RecentMediaGridBand(wiring: band, tint: tint, verb: isWhole ? verb : nil)
        }
    }

    /// La bande de la Galerie, quand c'est elle qu'on regarde. En plein écran la barre s'est retirée : la bande porte
    /// alors le verbe de l'hôte, à droite de la recherche (#26511).
    private func galleryBand(tabs: [ComposerDrawerTab]) -> RecentMediaGridBandWiring? {
        guard wiring.galleryIsGrid, tabs.contains(.gallery),
              (selection ?? seed.openingTab(among: tabs)) == .gallery else { return nil }
        return wiring.gallery?.band
    }

    /// Récents, Stickers et Emoji portent leur contenu (la Galerie aussi quand
    /// elle porte la grille, Meeshy quand l'hôte reçoit les fichiers) ; les autres onglets montrent la vue que l'hôte
    /// sert en ligne (#22694), à défaut leur porte : `ComposerDrawerPageRoute` décide.
    @ViewBuilder
    private func page(_ tab: ComposerDrawerTab, stickers: ComposerStickerDrawerState?, tabs: [ComposerDrawerTab]) -> some View {
        let inline = wiring.inline?.page(tab)
        switch ComposerDrawerPageRoute.route(tab, servedInline: inline != nil, galleryIsGrid: wiring.galleryIsGrid,
                                             filesServed: wiring.files != nil) {
        case .content:
            content(tab, stickers: stickers, tabs: tabs)
        case .inline, .door:
            routed(tab, inline: inline, tabs: tabs)
        }
    }

    private func query(_ tab: ComposerDrawerTab) -> ComposerPanelQuery? {
        ComposerDrawerSelection.query(tab, in: wiring.searching)
    }

    /// Ce que la vue à plat des stickers reçoit du champ du panneau ; `nil` : elle garde le sien.
    private func stickerSearch(_ stickers: ComposerStickerDrawerState?) -> StickerFlatHostSearch? {
        guard let stickers, let query = query(.stickers) else { return nil }
        return StickerFlatHostSearch(text: query.text, everywhere: query.everywhere) { [tint] isElsewhere in
            let nothing = ComposerPanelNothingFound(outcome: isElsewhere ? .elsewhere : .nothing, filterName: stickers.chip.title,
                                                    tint: tint, query: query)
            return (nothing.title, nothing.action)
        }
    }

    @ViewBuilder
    private func emojiPage(onPick: @escaping (String) -> Void) -> some View {
        let state = wiring.emojiState ?? ComposerEmojiDrawerState(recents: [], chosen: nil) { _ in }
        if let query = query(.emoji), query.isSearching {
            let found = state.found(query.text, everywhere: query.everywhere)
            let outcome = ComposerPanelSearchOutcome.of(isSearching: true, inFilter: found.count,
                                                        inTab: state.found(query.text, everywhere: true).count)
            if outcome == .list {
                ComposerDrawerEmojiPage(emojis: found, onPick: onPick)
            } else {
                ComposerPanelNothingFound(outcome: outcome, filterName: state.title, tint: tint, query: query)
            }
        } else {
            ComposerDrawerEmojiPage(emojis: state.emojis, onPick: onPick)
        }
    }

    /// La vue en ligne d'un onglet, ou sa porte ; l'onglet Meeshy y reçoit la puce de l'espace qu'il montre.
    private func routed(_ tab: ComposerDrawerTab, inline: AnyView?, tabs: [ComposerDrawerTab]) -> some View {
        ComposerDrawerRoutedPage(tab: tab, inline: inline, tint: tint,
                                 onClosePanel: onClosePanel, onDoor: { wiring.door(tab) })
            .environment(\.composerMeeshyFilter, tab == .meeshy ? shownSpace : nil)
            .environment(\.composerMeeshyFiles, tab == .meeshy ? wiring.files?.model : nil)
            .environment(\.composerContacts, tab == .contact ? wiring.contacts?.page : nil)
            .environment(\.meeshyPanelExit, isWhole ? wholeExit : nil)
            .environment(\.composerPanelSelectionCap, max(0, seed.selection.limit - attached))
            .environment(\.composerPanelDoor, Self.filesDoor(seed: seed, wiring: wiring))
            .environment(\.composerPanelPageIsCurrent, ComposerDrawerPageRoute.isCurrent(
                tab, selection: selection, tabs: tabs))
            .environment(\.composerPanelClose, onClosePanel)
            .environment(\.composerPanelPageSends) { wiring.searching?.wrappedValue.page(tab, sendsItself: $0) }
            .environment(\.composerPanelReturn) {
                selection = ComposerPanelReturn.target(leaving: tab, previous: previousTab, tabs: tabs)
            }
    }

    private var shownMeeshyChip: ComposerMeeshyChip? {
        Self.served(wiring.meeshy, wiring: wiring)?.shown(files: wiring.files != nil)
    }

    private var shownSpace: MeeshySpaceFilter? {
        guard case .space(let filter)? = shownMeeshyChip else { return nil }
        return filter
    }

    /// L'onglet Meeshy : la liste des fichiers sous une puce de fichier, l'espace sous une puce de l'espace.
    @ViewBuilder
    private func meeshyPage(tabs: [ComposerDrawerTab]) -> some View {
        switch shownMeeshyChip {
        case .file(let filter)?:
            if let files = wiring.files {
                ComposerFilesPage(wiring: files, filter: filter, tint: tint) { wiring.door(.meeshy) }
            }
        case .space?:
            routed(.meeshy, inline: wiring.inline?.page(.meeshy), tabs: tabs)
        case nil:
            EmptyView()
        }
    }

    @ViewBuilder
    private func content(_ tab: ComposerDrawerTab, stickers: ComposerStickerDrawerState?, tabs: [ComposerDrawerTab]) -> some View {
        switch tab {
        case .recents:
            if let sectioned = wiring.recents {
                recentsSections(sectioned)
            } else {
                recents()
            }
        case .gallery:
            VStack(spacing: 0) {
                if let gallery = wiring.gallery, let collection = gallery.collection {
                    ComposerGalleryCollectionCard(collection: collection, total: gallery.total)
                }
                recents()
            }
        case .stickers:
            if let destination = wiring.stickers {
                ComposerDrawerStickerPage(destination: destination, accentColor: accentHex, host: stickers?.host(accent: tint, search: stickerSearch(stickers)),
                                          onPicked: { wiring.onStickerPicked(); ComposerRecentsUsage.current?.record(.stickers) },
                                          onClose: onClosePanel)
            }
        case .emoji:
            if let emoji = wiring.emoji {
                emojiPage(onPick: emoji)
            }
        case .meeshy:
            meeshyPage(tabs: tabs)
        case .poll, .location, .contact, .kernel:
            EmptyView()
        }
    }

    /// Un sticker choisi dans Récents passe par le même relais que la page Stickers.
    private func recentsSections(_ sectioned: ComposerRecentsWiring) -> some View {
        var sources = sectioned.sources
        sources.onStickerPicked = wiring.onStickerPicked
        return ComposerRecentsPage(sectors: sectioned.sectors, focus: sectioned.focus, sources: sources,
                                   tint: tint) { selection = $0.typeTab }
    }
}

extension ComposerAddPanelView where Header == EmptyView, Recents == EmptyView {
    init(seed: ComposerAddPanelSeed, wiring: ComposerAddPanelWiring, presentation: MeeshyAddPanelPresentation,
         title: String?, verb: MeeshyAddPanelVerb?, selection: Binding<ComposerDrawerTab?>,
         tint: Color, accentHex: String, isDark: Bool, onClosePanel: @escaping () -> Void) {
        self.init(seed: seed, wiring: wiring, presentation: presentation, title: title, verb: verb,
                  selection: selection, tint: tint, accentHex: accentHex, isDark: isDark,
                  onClosePanel: onClosePanel, header: { EmptyView() }, recents: { EmptyView() })
    }
}

/// **Le second montage : la feuille autonome** (écran C1) — pour tout hôte
/// sans barre (scène, story, publication, réel). Elle porte le titre de
/// l'hôte et, dès qu'un média des récents est choisi, son verbe (« Poser (n) »,
/// `ComposerAddPanelVerbLaw.sheet`), qui les remet à l'hôte puis la referme.
/// La grille suit le plafond et le filtre de la graine.
struct ComposerAddPanelSheet: View {
    let seed: ComposerAddPanelSeed
    let title: String?
    let wiring: ComposerAddPanelWiring
    let accentColor: String
    let onClose: () -> Void

    @State private var selection: ComposerDrawerTab?
    @State private var picked: [String] = []
    @State private var commitRequest = 0
    @State private var committing = false
    /// La puce, l'album et le repère de la grille, comme sous la barre.
    @State private var drawer = ComposerDrawerSelection()
    @State private var kernelArrivals = SceneKernelArrivals()
    @State private var detent: PresentationDetent = .medium
    @State private var emojiFilter: ComposerEmojiShelf.Filter?
    /// Lus UNE fois, à l'installation de la feuille : `@StateObject` n'évalue son
    /// initialiseur qu'une fois, là où celui d'un `@State` se rejoue à chaque
    /// reconstruction de la struct par le parent.
    @StateObject private var emojiRecents = ComposerEmojiRecentsSnapshot()
    @StateObject private var recentMedia = RecentMediaStripModelHolder()
    @Environment(\.colorScheme) private var colorScheme

    private var tint: Color { Color(hex: accentColor) }

    var body: some View {
        ComposerGalleryObserving(index: recentMedia.gallery) { gallery in
            ComposerAddPanelView(seed: seed, wiring: servedWiring(gallery: gallery), presentation: .sheet, title: title,
                                 verb: verb, selection: $selection, tint: tint, accentHex: accentColor,
                                 isDark: colorScheme == .dark, onClosePanel: onClose,
                                 header: { EmptyView() }, recents: { recentsPage })
        }
            .padding(.top, MeeshySpacing.md)
            .presentationDetents([.medium, .large], selection: $detent)
            .presentationDragIndicator(.visible)
            .environment(\.kernelPickPlace, seed.destination)
            .environment(\.composerPanelNeeds) { needed in if needed >= .large { detent = .large } }
            .modifier(ComposerCapabilityWatch(drawer: $drawer, shown: selection, offer: seed.offer, serves: { _ in wiring.onAdd != nil }))
            // Tout est posé quand la grille a vidé sa sélection : la feuille se referme.
            .adaptiveOnChange(of: picked) { _, now in
                guard committing, now.isEmpty else { return }
                committing = false
                onClose()
            }
    }

    private func servedWiring(gallery: ComposerGalleryIndex) -> ComposerAddPanelWiring {
        var wiring = wiring.servingSceneGrid(head: recentMedia.head, gallery: gallery, selection: $drawer)
            .servingSceneSources(files: recentMedia.files, selection: $drawer, isPreparing: kernelArrivals.isWaiting) { receive($0) }
        wiring.mediaFilter = seed.mediaFilter(chosen: drawer.mediaFilter)
        wiring.onMediaFilter = { drawer.chooseMediaFilter($0) }
        if wiring.emoji != nil {
            wiring.emojiState = ComposerEmojiDrawerState(recents: emojiRecents.emojis, chosen: emojiFilter) { emojiFilter = $0 }
        }
        return wiring
    }

    /// Le choix du Kernel arrivé en entier part à la scène ; l'hôte referme la feuille, donc verrouille.
    private func receive(_ event: KernelPickEvent) {
        guard let items = kernelArrivals.receive(event), let onAdd = wiring.onAdd else { return }
        Task {
            let files = await SceneKernelExit.files(of: items)
            if !files.isEmpty { onAdd(files) }
        }
    }

    private var verb: MeeshyAddPanelVerb? {
        ComposerAddPanelVerbLaw.sheet(destination: seed.destination, picked: picked.count).map { action in
            MeeshyAddPanelVerb(title: action.title, identifier: "composer.addPanel.verb", companion: verbCompanion) {
                committing = true
                commitRequest += 1
            }
        }
    }

    /// « Kernel » ne pose rien et garde la sélection (`RecentMediaKernelKeepExit`) : la grille le joue.
    private var verbCompanion: MeeshyAddPanelVerb.Companion? {
        ComposerAddPanelVerbLaw.sheetCompanion(
            picked: picked.count,
            offersKernel: KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered)
        ).map { option in
            MeeshyAddPanelVerb.Companion(
                title: String(localized: "composer.recent.keepSelection", defaultValue: "Kernel", bundle: .main),
                systemImage: MessageActionVerb.keepInKernel.symbol,
                accessibilityLabel: String(localized: "composer.a11y.keepSelection", defaultValue: "Ajouter la sélection au Kernel", bundle: .main),
                identifier: "composer.addPanel.kernel"
            ) { recentMedia.grid.ask(option) }
        }
    }

    @ViewBuilder
    private var recentsPage: some View {
        if let recentPick = wiring.recentPick {
            RecentMediaStrip(
                model: recentMedia.model,
                accentColor: accentColor,
                onOpenLibrary: { _ in wiring.door(.gallery) },
                onSelect: recentPick,
                onSelectionChanged: { picked = $0 },
                selectionCap: seed.selection.limit,
                filter: seed.mediaFilter(chosen: drawer.mediaFilter),
                collection: drawer.galleryCollection,
                jump: drawer.galleryJump,
                onTopDate: recentMedia.gallery.topDateRelay,
                confirmsWithHostVerb: true,
                commitRequest: commitRequest,
                session: recentMedia.grid,
                inline: recentMedia.inline
            )
            .modifier(ComposerGalleryLoading(holder: recentMedia, selection: $drawer, seed: seed))
        }
    }

    static var sceneTitle: String {
        String(localized: "composer.addPanel.sceneTitle", defaultValue: "Ajouter à la scène", bundle: .main)
    }
}
