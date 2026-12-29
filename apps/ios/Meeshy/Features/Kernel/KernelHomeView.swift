import MeeshySDK
import MeeshyUI
import SwiftUI

/// K2 / N7 — le Kernel ouvert (#22450, refait par #23820) : des puces qui
/// FILTRENT un seul contenu — Récents (toutes les photos et vidéos), puis un
/// type —, « Réglages » épinglée, et « Sortir ». Tout ce que le code ouvre se
/// déchiffre d'un coup (#23824) : passer d'une puce à l'autre ne relit rien.
/// Un appui long ouvre la sélection multiple (#23821) ; choisir envoie sans
/// confirmation (#23822). UNE visionneuse pour tout l'accueil.
struct KernelHomeView: View {
    @ObservedObject var model: KernelVaultModel
    var mode: KernelRootView.Mode = .browse
    var showsExit = true
    let onExit: () -> Void
    /// `nil` : rien n'est encore touché, l'accueil montre ce pour quoi on l'a ouvert.
    @State private var shown: KernelHomeChip?
    @Environment(\.kernelOpensOn) private var opensOn
    @State private var settings = false
    @State private var viewing: KernelEntry?
    @State private var selection = KernelSelection()
    @State private var exporting: KernelExport?
    @State private var refusal: String?
    /// Les publications et les communautés relues en direct, en mémoire : elles partent avec cet écran, donc avec les clés.
    @StateObject private var bookmarks = KernelLiveBookmarks()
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
            KernelHomeChipsBar(selected: searchesEverywhere ? nil : current, onShow: show, onSettings: { settings = true },
                               servesMessages: model.servesMessages, showsChats: deliver == nil)
                .padding(.top, MeeshySpacing.sm)
            content.frame(maxHeight: .infinity)
            bottomBar
        }
        .frame(maxHeight: .infinity)
        .sheet(isPresented: $settings) { NavigationStack { KernelSettingsDoor(model: model) } }
        .sheet(item: $viewing) { entry in
            KernelViewerView(model: model, entry: entry, onSend: sendFromViewer(entry))
        }
        .modifier(KernelExportFlow(asked: $exporting))
        .modifier(KernelRefusalAlert(message: $refusal))
        .task(id: decodeKey) { await model.decodeEverything() }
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

    /// Les messages et les liens gardés n'ont pas de nom à chercher ; un Kernel vide non plus.
    private var isSearchable: Bool { !current.isReadApart && !listed.isEmpty }
    private var searchesEverywhere: Bool { panelQuery?.everywhere == true && !current.isReadApart }

    /// La recherche du panneau, tant qu'elle a un texte.
    private var search: KernelSearch? {
        guard let query = panelQuery, query.isSearching else { return nil }
        let inKernel = KernelSearch.found(listed, words: query.words).count
        let isReading = KernelCategory.allCases.contains { model.isReadable($0) && model.entries[$0] == nil }
        let name = current.folder.map(KernelCategoryLabel.title) ?? KernelHomeCopy.recents
        return KernelSearch(words: query.words) { [panelTint] inFilter in
            ComposerPanelNothingFound(outcome: .of(isSearching: true, inFilter: inFilter, isReading: isReading, inTab: inKernel),
                                      filterName: name, tint: panelTint ?? MeeshyColors.brandPrimary, query: query)
        }
    }

    private var current: KernelHomeChip {
        let chip = shown ?? opensOn
        return KernelHomeChip.scrolling(servesMessages: model.servesMessages, showsChats: deliver == nil).contains(chip) ? chip : .home
    }

    /// Ce qui demande de relire : un compte servi, un dossier qui devient lisible ou change de code.
    private var decodeKey: String {
        KernelCategory.allCases
            .map { "\(model.servedCount(of: $0) ?? -1).\(model.isReadable($0)).\(model.mode(of: $0))" }
            .joined(separator: "|")
    }

    @ViewBuilder private var content: some View {
        if current == .chats {
            KernelChatsShelf(model: model)
        } else if current == .messages {
            KernelKeptList(model: model, deletes: deliver == nil)
        } else if current == .publications || current == .communities {
            KernelBookmarkList(model: model, bookmarks: bookmarks, folder: current == .communities ? .communities : .publications,
                               isBrowsing: deliver == nil)
                .id(current)
        } else if searchesEverywhere, let search {
            let found = KernelSearch.found(listed, words: search.words)
            if found.isEmpty {
                search.nothing(0)
            } else {
                KernelEntryList(model: model, entries: found, selection: selection, onTouch: touch, onHold: hold)
            }
        } else if let folder = current.folder {
            KernelCategoryView(model: model, category: folder, selection: selection, search: search,
                               onTouch: touch, onHold: hold, onBack: { show(.home) })
                .id(folder)
        } else {
            KernelRecentsFeed(model: model, selection: selection, search: search, onTouch: touch, onHold: hold)
        }
    }

    @ViewBuilder private var bottomBar: some View {
        if selection.isActive {
            KernelSelectionBar(count: selection.ids.count, sends: deliver != nil,
                               onCancel: endSelection, onSend: sendSelection, onDelete: deleteSelection, onExport: exportSelection)
                .transition(.move(edge: .bottom).combined(with: .opacity))
        } else if showsExit {
            MeeshyButton(KernelHomeCopy.exit, kind: .text, action: onExit)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
                .padding(.bottom, MeeshySpacing.sm)
                .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    private func show(_ chip: KernelHomeChip) {
        guard chip.filters else { return }
        panelQuery?.onEverywhere(false)
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { shown = chip }
    }

    private func touch(_ entry: KernelEntry) {
        switch KernelEntryTouch.resolve(picking: deliver != nil, selecting: selection.isActive) {
        case .toggle: if !selection.toggle(entry.id) { HapticFeedback.warning() }
        case .view, .previewToSend: viewing = entry
        }
    }

    private func hold(_ entry: KernelEntry) {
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
        return { data in
            guard cap != 0 else { return HapticFeedback.warning() }
            viewing = nil
            model.send([entry], decoded: data.map { [entry.id: $0] } ?? [:], deliver: deliver)
            revealBar?()
        }
    }

    private func sendSelection() {
        guard let deliver else { return }
        let picked = selection.picked(from: listed, id: \.id)
        endSelection()
        model.send(picked, deliver: deliver)
        revealBar?()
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
    let selection: KernelSelection
    var search: KernelSearch?
    let onTouch: (KernelEntry) -> Void
    let onHold: (KernelEntry) -> Void
    @State private var window = KernelFeed.pageSize

    private var folders: [KernelCategory] {
        KernelFeed.recentFolders(readable: model.isReadable, mode: model.mode(of:))
    }

    var body: some View {
        let entries = KernelFeed.merged(folders.map { model.entries[$0] ?? [] }) { $0.row.createdAt }
        let waiting = folders.contains { model.entries[$0] == nil || model.listing.contains($0) }
        if entries.isEmpty && waiting {
            KernelTilePlaceholders()
        } else if entries.isEmpty {
            KernelEmptyFolder()
        } else if let search {
            let found = KernelSearch.found(entries, words: search.words)
            if found.isEmpty {
                search.nothing(0)
            } else {
                ScrollView { KernelEntryGrid(entries: found, selection: selection, onTouch: onTouch, onHold: onHold, onShown: { await model.readShown($0) }) }
            }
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
        if let all = model.entries[category], !all.isEmpty {
            let entries = search.map { KernelSearch.found(all, words: $0.words) } ?? all
            if let search, entries.isEmpty {
                search.nothing(0)
            } else if category == .image || category == .video {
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
