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
    @State private var shown: KernelHomeChip = .home
    @State private var settings = false
    @State private var viewing: KernelEntry?
    @State private var selection = KernelSelection()
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    private var deliver: (@MainActor (KernelPickEvent) -> Void)? {
        if case .pick(let deliver) = mode { return deliver }
        return nil
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            KernelHomeChipsBar(selected: current, onShow: show, onSettings: { settings = true }, servesMessages: showsMessages)
                .padding(.top, MeeshySpacing.sm)
            content.frame(maxHeight: .infinity)
            bottomBar
        }
        .frame(maxHeight: .infinity)
        .sheet(isPresented: $settings) { NavigationStack { KernelSettingsView(model: model) } }
        .sheet(item: $viewing) { entry in
            KernelViewerView(model: model, entry: entry, onSend: sendFromViewer(entry))
        }
        .task(id: decodeKey) { await model.decodeEverything() }
    }

    /// Un message gardé ne s'envoie pas comme une pièce : la puce manque quand on choisit.
    private var showsMessages: Bool { model.servesMessages && deliver == nil }
    private var current: KernelHomeChip { shown == .messages && !showsMessages ? .home : shown }

    /// Ce qui demande de relire : un compte servi, un dossier qui devient lisible ou change de code.
    private var decodeKey: String {
        KernelCategory.allCases
            .map { "\(model.servedCount(of: $0) ?? -1).\(model.isReadable($0)).\(model.mode(of: $0))" }
            .joined(separator: "|")
    }

    @ViewBuilder private var content: some View {
        if current == .messages {
            KernelKeptList(model: model)
        } else if let folder = current.folder {
            KernelCategoryView(model: model, category: folder, selection: selection,
                               onTouch: touch, onHold: hold, onBack: { show(.home) })
                .id(folder)
        } else {
            KernelRecentsFeed(model: model, selection: selection, onTouch: touch, onHold: hold)
        }
    }

    @ViewBuilder private var bottomBar: some View {
        if selection.isActive {
            KernelSelectionBar(count: selection.ids.count, sends: deliver != nil,
                               onCancel: endSelection, onSend: sendSelection, onDelete: deleteSelection)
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
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { shown = chip }
    }

    private func touch(_ entry: KernelEntry) {
        switch KernelEntryTouch.resolve(picking: deliver != nil, selecting: selection.isActive) {
        case .toggle: selection.toggle(entry.id)
        case .view, .previewToSend: viewing = entry
        }
    }

    private func hold(_ entry: KernelEntry) {
        HapticFeedback.medium()
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { selection.begin(with: entry.id) }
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
            viewing = nil
            model.send([entry], decoded: data.map { [entry.id: $0] } ?? [:], deliver: deliver)
        }
    }

    private func sendSelection() {
        guard let deliver else { return }
        let picked = selection.picked(from: listed, id: \.id)
        endSelection()
        model.send(picked, deliver: deliver)
    }

    private func deleteSelection() {
        let picked = selection.picked(from: listed, id: \.id)
        endSelection()
        Task { for entry in picked { await model.delete(entry) } }
    }
}

/// Récents (#23820) : toutes les photos et vidéos des dossiers qui héritent du code du Kernel, du plus récent au
/// plus ancien, servies par pages quand la dernière tuile paraît. Le contenu est déjà déchiffré : rien n'attend.
struct KernelRecentsFeed: View {
    @ObservedObject var model: KernelVaultModel
    let selection: KernelSelection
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
        } else {
            ScrollView {
                KernelEntryGrid(entries: Array(entries.prefix(window)), selection: selection,
                                onTouch: onTouch, onHold: onHold,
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
    let onTouch: (KernelEntry) -> Void
    let onHold: (KernelEntry) -> Void
    /// « Annuler » du code d'un dossier : retour aux Récents, jamais la fermeture de l'hôte.
    let onBack: () -> Void

    var body: some View {
        Group {
            if !model.isReadable(category) {
                KernelUnlockView(model: model, info: model.lockInfo, category: category, onCancel: onBack)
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
        if let entries = model.entries[category], !entries.isEmpty {
            if category == .image || category == .video {
                ScrollView {
                    KernelEntryGrid(entries: entries, selection: selection, onTouch: onTouch, onHold: onHold)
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
