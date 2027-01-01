import MeeshySDK
import MeeshyUI
import SwiftUI

/// K2 / N7 — le Kernel ouvert (#22450, refait par #23820) : des puces qui
/// FILTRENT un seul contenu — Récents (toutes les photos et vidéos), puis un
/// type —, « Réglages » épinglée, et « Sortir ». Tout ce que le code ouvre se
/// déchiffre d'un coup (#23824) : passer d'une puce à l'autre ne relit rien.
/// Un appui long ouvre le menu de l'élément (#26895), d'où part la sélection multiple ; choisir envoie sans
/// confirmation (#23822). Une galerie pour les
/// médias, une visionneuse pour les documents (#26894).
struct KernelHomeView: View {
    @ObservedObject var model: KernelVaultModel
    var mode: KernelRootView.Mode = .browse
    var showsExit = true
    let onExit: () -> Void
    /// `nil` : rien n'est encore touché, l'accueil montre ce pour quoi on l'a ouvert.
    @State private var shown: KernelHomeChip?
    @Environment(\.kernelOpensOn) private var opensOn
    @State private var settings = false
    /// Un document ouvert ; photos, vidéos et sons s'ouvrent dans la galerie.
    @State private var viewing: KernelEntry?
    @State private var gallery: KernelGalleryOpening?
    @State private var selection = KernelSelection()
    @State private var asked: KernelItemRequest?
    @State private var exporting: KernelExport?
    @State private var refusal: String?
    /// Les publications et les communautés relues en direct, en mémoire : elles partent avec cet écran, donc avec les clés.
    @StateObject private var bookmarks = KernelLiveBookmarks()
    /// Hors du panneau d'ajout, l'écran tient lui-même le texte cherché ; il part avec lui.
    @State private var ownSearch = ComposerDrawerSelection()
    @State private var finder = KernelKeptFinder()
    @Environment(\.composerPanelQuery) private var panelQuery
    @Environment(\.composerPanelTint) private var panelTint
    @Environment(\.composerPanelSelectionCap) private var panelCap
    @Environment(\.composerPanelRevealBar) private var revealBar
    @Environment(\.composerPanelPageSends) private var pageSends
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    private var deliver: (@MainActor (KernelPickEvent) -> Void)? {
        if case .pick(let deliver) = mode { return deliver }
        return nil
    }

    /// Ce que le panneau prend encore ; gérer n'a pas de plafond.
    private var cap: Int? { deliver == nil ? nil : panelCap }

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            VStack(spacing: 0) {
                if panelQuery == nil, let query, isSearchable || query.isSearching { KernelSearchField(query: query) }
                KernelHomeChipsBar(selected: searchesEverywhere ? nil : current, onShow: show, onSettings: { settings = true },
                                   servesMessages: model.servesMessages, showsChats: deliver == nil)
                    .padding(.top, MeeshySpacing.sm)
            }
            if query?.isSearching != true {
                KernelQueueStrip(showing: current, onOpen: show, onRetry: { KernelQueueRunner.shared.resume(with: model) })
            }
            content.frame(maxHeight: .infinity)
                .scrollDismissesKeyboard(.immediately)
                .modifier(KernelSearchReading(model: model, bookmarks: bookmarks,
                                              isNeeded: query?.isSearching == true && (current.isKept || searchesEverywhere)))
            bottomBar
        }
        .frame(maxHeight: .infinity)
        // Tirer les résultats vers le bas fermait la feuille, et le Kernel avec elle : « Fermer » reste là pour sortir.
        .interactiveDismissDisabled(panelQuery == nil && query?.isSearching == true)
        .sheet(isPresented: $settings) { NavigationStack { KernelSettingsDoor(model: model) } }
        .sheet(item: $viewing) { entry in
            KernelViewerView(model: model, entry: entry, onSend: sendFromViewer(entry))
        }
        .modifier(ZoomCover(item: $gallery, route: MediaZoomRoute(source: { MediaZoomLaw.id(.kernel, $0.id) }, surface: .kernel)) { opening in
            KernelGalleryView(model: model, opening: opening, onSend: sendFromGallery)
        })
        .modifier(MediaZoomScope())
        .modifier(KernelExportFlow(asked: $exporting))
        .modifier(KernelItemFlows(asked: $asked, model: model, deliver: deliver, onDelivered: { revealBar?() }, onExport: exportRetouched))
        .environment(\.kernelItemMenu, KernelItemMenu(picking: deliver != nil, exports: model.allowsExport, onAction: act))
        .modifier(KernelRefusalAlert(message: $refusal))
        .task(id: decodeKey) {
            await model.decodeEverything()
            KernelQueueRunner.shared.resume(with: model)
            model.gathering?.start(with: model)
        }
        .modifier(KernelUnderWayFollower(model: model, adds: .shared))
        .adaptiveOnChange(of: opensOn) { _, _ in shown = nil }
        .adaptiveOnChange(of: cap) { _, now in selection.cap = now }
        .adaptiveOnChange(of: selection.ids) { _, now in model.reunion?.spare(now) }
        .adaptiveOnChange(of: selection.isActive) { _, now in pageSends?(now) }
        .onAppear { panelQuery?.onSearchable(isSearchable) }
        .adaptiveOnChange(of: isSearchable) { _, now in panelQuery?.onSearchable(now) }
        .onDisappear {
            panelQuery?.write("")
            panelQuery?.onSearchable(false)
            pageSends?(false)
        }
    }

    /// Un Kernel vide n'a rien à chercher.
    private var isSearchable: Bool {
        !listed.isEmpty || !model.apart.entries.isEmpty || model.servesMessages && (model.keptShelf.entries.map { !$0.isEmpty } ?? ((model.status?.keptFolder?.itemCount ?? 0) > 0))
    }
    /// Les chats rangés ici ne se cherchent pas : leur puce ne montre aucun champ, sauf si l'on cherche partout.
    private var query: ComposerPanelQuery? {
        let query = panelQuery ?? ComposerDrawerSelection.query(.kernel, in: $ownSearch)
        return current.isReadApart && query?.everywhere != true ? nil : query
    }
    private var searchesEverywhere: Bool { query?.everywhere == true && query?.isSearching == true }

    /// La recherche, tant qu'elle a un texte.
    private var search: KernelSearch? {
        guard let query, query.isSearching else { return nil }
        let entries = model.servesMessages ? model.readableKept : []
        let kept = finder.found(entries, words: query.words, in: bookmarks)
        let failure = failure(of: entries)
        let found = KernelSearch.found(listed, words: query.words).count + kept.count
        let isReading = keepsReading(entries) || KernelCategory.allCases.contains { model.isReadable($0) && model.entries[$0] == nil }
        // Une lecture coupée n'est pas « Aucun résultat » : « Chercher partout » la dit et la relance.
        let outcome = ComposerPanelSearchOutcome.of(isSearching: true, inFilter: 0, isReading: isReading,
                                                    inTab: found == 0 && failure != nil ? 1 : found)
        let block = ComposerPanelNothingFound(outcome: outcome, filterName: current.title, tint: panelTint ?? MeeshyColors.brandPrimary, query: query)
        return KernelSearch(words: query.words, kept: kept, failure: failure,
                            nothing: KernelNothingFound(block: block, reading: KernelSearchReading(model: model, bookmarks: bookmarks)))
    }

    /// Des pages ou des liens restent à lire : on ne conclut pas encore.
    private func keepsReading(_ kept: [KernelKeptEntry]) -> Bool {
        guard model.servesMessages, !model.keptShelf.hasFailed, !model.apart.hasFailed else { return false }
        return model.apart.isUnread || model.keptShelf.entries == nil || model.keptShelf.cursor != nil || says(nil, in: kept)
    }

    private func failure(of kept: [KernelKeptEntry]) -> KernelSearch.Failure? {
        guard model.servesMessages else { return nil }
        if model.keptShelf.hasFailed {
            return KernelSearch.Failure(title: KernelKeptCopy.listFailed, isShelf: true) {
                Task { await model.readShelf(fromStart: model.keptShelf.entries == nil) }
            }
        }
        if model.apart.hasFailed {
            return KernelSearch.Failure(title: KernelKeptCopy.listFailed, isShelf: true) { Task { await model.apart.readAgain() } }
        }
        guard !keepsReading(kept), says(.unreachable, in: kept) else { return nil }
        return KernelSearch.Failure(title: KernelBookmarkCopy.unreachable, isShelf: false) { bookmarks.retryTexts(of: kept) }
    }

    private func says(_ card: KernelKeptCard?, in kept: [KernelKeptEntry]) -> Bool {
        kept.contains { entry in entry.linkedId.map { bookmarks.card(of: $0) == card } ?? false }
    }

    private var current: KernelHomeChip {
        let chip = shown ?? opensOn.chip
        return KernelHomeChip.scrolling(servesMessages: model.servesMessages, showsChats: deliver == nil).contains(chip) ? chip : .home
    }

    /// Ce qui demande de relire : un compte servi, un dossier qui devient lisible ou change de code.
    private var decodeKey: String {
        KernelCategory.allCases
            .map { "\(model.servedCount(of: $0) ?? -1).\(model.isReadable($0)).\(model.mode(of: $0))" }
            .joined(separator: "|")
    }

    @ViewBuilder private var content: some View {
        if searchesEverywhere, let search {
            KernelEverywhereList(model: model, bookmarks: bookmarks, files: KernelSearch.found(listed, words: search.words), search: search,
                                 selection: selection, isBrowsing: deliver == nil, onTouch: touch, onHold: hold)
        } else if current == .chats {
            KernelChatsShelf(model: model)
        } else if current == .messages {
            KernelKeptList(model: model, deletes: deliver == nil, search: search, onBack: { show(.home) })
        } else if current == .publications || current == .communities {
            KernelBookmarkList(model: model, bookmarks: bookmarks, folder: current == .communities ? .communities : .publications,
                               isBrowsing: deliver == nil, search: search, onBack: { show(.home) })
                .id(current)
        } else if let folder = current.folder {
            KernelCategoryView(model: model, adds: .shared, category: folder, selection: selection, search: search,
                               onTouch: touch, onHold: hold, onBack: { show(.home) })
                .id(folder)
        } else {
            KernelRecentsFeed(model: model, adds: .shared, selection: selection, search: search, onTouch: touch, onHold: hold)
        }
    }

    @ViewBuilder private var bottomBar: some View {
        if selection.isActive {
            KernelSelectionBar(count: selection.ids.count, sends: deliver != nil,
                               onCancel: endSelection, onSend: sendSelection, onDelete: deleteSelection,
                               onExport: onExportSelection)
                .transition(.move(edge: .bottom).combined(with: .opacity))
        } else if showsExit, query?.isSearching != true { // au clavier, la place va aux résultats
            MeeshyButton(KernelHomeCopy.exit, kind: .text, action: onExit)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
                .padding(.bottom, MeeshySpacing.sm)
                .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    private var onExportSelection: (() -> Void)? {
        guard model.allowsExport else { return nil }
        return { exportSelection() }
    }

    private func show(_ chip: KernelHomeChip) {
        guard chip.filters else { return }
        query?.onEverywhere(false)
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { shown = chip }
    }

    private func touch(_ entry: KernelEntry) {
        switch KernelEntryTouch.resolve(picking: deliver != nil, selecting: selection.isActive) {
        case .toggle: if entry.isUnderWay || !selection.toggle(entry.id) { HapticFeedback.warning() }
        case .view, .previewToSend:
            gallery = KernelGalleryOpening(from: entry, in: model, words: search?.words)
            if gallery == nil { viewing = entry }
        }
    }

    /// Le menu d'un élément (#26895) : ce que l'accueil sait faire lui-même, le reste par ses parcours.
    private func act(_ action: KernelItemAction, on entry: KernelEntry) {
        switch action {
        case .place: if let deliver { send(entry, opened: nil, to: deliver) }
        case .select: hold(entry)
        case .export: exporting = KernelExport([entry], from: model)
        case .edit where cap == 0: HapticFeedback.warning()
        case .edit, .scene, .delete: asked = KernelItemRequest(action: action, entry: entry)
        }
    }

    private func hold(_ entry: KernelEntry) {
        guard !entry.isUnderWay else { return HapticFeedback.warning() }
        selection.cap = cap
        let entered = meeshyWithMotion(.morph, reduceMotion: reduceMotion) { selection.begin(with: entry.id) }
        entered ? HapticFeedback.medium() : HapticFeedback.warning()
    }

    private func endSelection() {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { selection.end() }
    }

    /// Tout ce qui est listé, toutes puces confondues : une coche survit au changement de filtre.
    private var listed: [KernelEntry] {
        KernelCategory.allCases.flatMap { model.entries[$0] ?? [] }
    }

    /// L'aperçu a déjà déchiffré le contenu : l'envoi ne le relit pas.
    private func sendFromViewer(_ entry: KernelEntry) -> ((Data?) -> Void)? {
        guard let deliver else { return nil }
        return { data in send(entry, opened: data, to: deliver) }
    }

    private var sendFromGallery: ((KernelEntry, Data?) -> Void)? {
        guard let deliver else { return nil }
        return { entry, data in send(entry, opened: data, to: deliver) }
    }

    private func send(_ entry: KernelEntry, opened data: Data?, to deliver: @escaping @MainActor (KernelPickEvent) -> Void) {
        guard cap != 0 else { return HapticFeedback.warning() }
        viewing = nil
        gallery = nil
        model.send([entry], decoded: data.map { [entry.id: $0] } ?? [:], deliver: deliver)
        revealBar?()
    }

    private func sendSelection() {
        guard let deliver else { return }
        let picked = selection.picked(from: listed, id: \.id)
        endSelection()
        model.send(picked, deliver: deliver)
        revealBar?()
    }

    /// Une pièce retouchée sort par le même chemin ; sans ce droit, elle se publie.
    private var exportRetouched: ((KernelExport) -> Void)? {
        guard model.allowsExport else { return nil }
        return { export in exporting = export }
    }

    private func exportSelection() {
        exporting = KernelExport(selection.picked(from: listed, id: \.id), from: model)
        endSelection()
    }

    /// Refusée, la suppression le dit et laisse coché ce qui reste.
    private func deleteSelection() {
        let picked = selection.picked(from: listed, id: \.id)
        endSelection()
        Task {
            let left = await KernelBatchDeletion.run(picked, in: model)
            guard !left.isEmpty else { return }
            meeshyWithMotion(.morph, reduceMotion: reduceMotion) { selection.resume(with: left.map(\.id)) }
            refusal = model.lastError
        }
    }
}

/// Récents (#23820) : toutes les photos et vidéos des dossiers qui héritent du code du Kernel, du plus récent au
/// plus ancien, servies par pages quand la dernière tuile paraît. Le contenu est déjà déchiffré : rien n'attend.
struct KernelRecentsFeed: View {
    @ObservedObject var model: KernelVaultModel
    @ObservedObject var adds: KernelAddsUnderWay
    let selection: KernelSelection
    var search: KernelSearch?
    let onTouch: (KernelEntry) -> Void
    let onHold: (KernelEntry) -> Void
    @State private var window = KernelFeed.pageSize

    private var folders: [KernelCategory] {
        KernelFeed.recentFolders(readable: model.isReadable, mode: model.mode(of:))
    }

    var body: some View {
        let entries = KernelFeed.merged(folders.map { adds.entries(in: $0, of: model) + (model.entries[$0] ?? []) }) { $0.row.createdAt }
        let waiting = folders.contains { model.entries[$0] == nil || model.listing.contains($0) }
        if let search {
            let found = KernelSearch.found(entries, words: search.words)
            if found.isEmpty {
                search.nothing
            } else {
                ScrollView { KernelEntryGrid(entries: found, selection: selection, onTouch: onTouch, onHold: onHold, onShown: { await model.readShown($0) }) }
            }
        } else if entries.isEmpty && waiting {
            KernelTilePlaceholders()
        } else if entries.isEmpty {
            KernelEmptyFolder()
        } else {
            ScrollView {
                KernelEntryGrid(entries: Array(entries.prefix(window)), selection: selection,
                                onTouch: onTouch, onHold: onHold, onShown: { await model.readShown($0) },
                                onReachEnd: { window = KernelFeed.extended(window, total: entries.count) })
            }
        }
    }
}

/// N8 / N9 — un type : grille (images, vidéos) ou liste (documents, musique). Un dossier à code propre demande
/// son code en place ; il reste ouvert une minute après qu'on en est sorti (K3).
struct KernelCategoryView: View {
    @ObservedObject var model: KernelVaultModel
    @ObservedObject var adds: KernelAddsUnderWay
    let category: KernelCategory
    let selection: KernelSelection
    var search: KernelSearch?
    let onTouch: (KernelEntry) -> Void
    let onHold: (KernelEntry) -> Void
    /// « Annuler » du code d'un dossier : retour aux Récents, jamais la fermeture de l'hôte.
    let onBack: () -> Void

    var body: some View {
        Group {
            if !model.isReadable(category) {
                // Rouvert sans son code, le Kernel demande d'abord le sien (D7) : lui seul ouvre le dossier.
                KernelUnlockView(model: model, info: model.lockInfo, category: model.isReduced ? nil : category, onCancel: onBack)
                    .id(model.isReduced)
            } else {
                VStack(spacing: MeeshySpacing.md) {
                    KernelUnreadableDeposits(model: model, category: category)
                    folder.frame(maxHeight: .infinity)
                }
            }
        }
        .onAppear { model.categoryEntered(category) }
        .onDisappear { model.categoryLeft(category) }
    }

    @ViewBuilder private var folder: some View {
        let all = adds.entries(in: category, of: model) + (model.entries[category] ?? [])
        let entries = search.map { KernelSearch.found(all, words: $0.words) } ?? all
        if let search, entries.isEmpty {
            search.nothing
        } else if !entries.isEmpty {
            if category == .image || category == .video {
                ScrollView {
                    KernelEntryGrid(entries: entries, selection: selection, onTouch: onTouch, onHold: onHold, onShown: { await model.readShown($0) })
                }
            } else {
                KernelEntryList(model: model, entries: entries, selection: selection, onTouch: onTouch, onHold: onHold)
            }
        } else if model.entries[category] == nil || model.listing.contains(category) {
            KernelTilePlaceholders()
        } else if model.unreadableDeposits[category]?.isEmpty ?? true {
            KernelEmptyFolder()
        } else {
            Spacer()
        }
    }
}
