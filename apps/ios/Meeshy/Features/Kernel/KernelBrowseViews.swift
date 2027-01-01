import MeeshySDK
import MeeshyUI
import SwiftUI

/// La trame des tuiles du Kernel, chargées ou en attente : celle de toutes les grilles de médias (#26894).
enum KernelTileGrid {
    static let spacing = MediaHubGridLayout.spacing
    static let margin = MediaHubGridLayout.margin
    static let columns = MediaHubGridLayout.columns
}

/// Une grille de tuiles déchiffrées (#23820) : toucher ouvre ou coche, l'appui long ouvre le menu (#26895).
/// `onReachEnd` sert la page suivante quand la dernière tuile paraît.
struct KernelEntryGrid: View {
    let entries: [KernelEntry]
    let selection: KernelSelection
    let onTouch: (KernelEntry) -> Void
    let onHold: (KernelEntry) -> Void
    /// Une tuile paraît : ce qui manque à une vidéo ancienne se lit alors.
    var onShown: @MainActor (KernelEntry) async -> Void = { _ in }
    var onReachEnd: () -> Void = {}

    var body: some View {
        LazyVGrid(columns: KernelTileGrid.columns, spacing: KernelTileGrid.spacing) {
            ForEach(entries) { entry in
                KernelSealedTile(entry: entry, isSelecting: selection.isActive && !entry.isUnderWay, number: selection.number(of: entry.id))
                    .modifier(KernelUnderWayMark(entry: entry, place: .tile))
                    .contentShape(Rectangle())
                    .modifier(KernelItemTouch(entry: entry, isSelecting: selection.isActive, onTouch: { onTouch(entry) }, onHold: { onHold(entry) }))
                    .modifier(MediaZoomSource(id: MediaZoomLaw.id(.kernel, entry.id)))
                    .onAppear { if entry.id == entries.last?.id { onReachEnd() } }
                    .task { await onShown(entry) }
            }
        }
        .padding(.horizontal, KernelTileGrid.margin)
    }
}

/// Documents et musique : une ligne par élément, les mêmes gestes que la grille. `more` : ce qui suit dans la même liste.
struct KernelEntryList<More: View>: View {
    @ObservedObject var model: KernelVaultModel
    let entries: [KernelEntry]
    var title: String?
    let selection: KernelSelection
    let onTouch: (KernelEntry) -> Void
    let onHold: (KernelEntry) -> Void
    @ViewBuilder let more: () -> More
    @State private var pendingDelete: KernelEntry?
    @State private var refusal: String?
    @Environment(\.composerPanelTint) private var tint

    var body: some View {
        List {
            if let title, !entries.isEmpty {
                Section { rows } header: { KernelListHeader(title: title) }
            } else {
                rows
            }
            more()
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .adaptiveOnChange(of: pendingDelete?.id) { _, asked in model.reunion?.spare([asked].compactMap(\.self)) }
        .alert(KernelHomeCopy.deleteQuestion(1),
               isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
            Button(KernelHomeCopy.delete, role: .destructive) {
                guard let entry = pendingDelete else { return }
                pendingDelete = nil
                Task { if await !model.deletes(entry) { refusal = model.lastError } }
            }
            Button(KernelHomeCopy.cancel, role: .cancel) { pendingDelete = nil }
        }
        .modifier(KernelRefusalAlert(message: $refusal))
    }

    private var rows: some View {
        ForEach(entries) { entry in
            HStack(spacing: MeeshySpacing.sm) {
                line(entry)
                if !selection.isActive, entry.manifest.mimeType.hasPrefix("audio/") {
                    KernelSoundButton(mimeType: entry.manifest.mimeType) { try await sound(of: entry, progress: $0) }
                }
            }
            .listRowBackground(Color.clear)
            .task { await model.readShown(entry) }
            .modifier(KernelSwipeDelete(onDelete: entry.isUnderWay ? nil : { pendingDelete = entry }))
        }
    }

    private func line(_ entry: KernelEntry) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            if selection.isActive, !entry.isUnderWay {
                ComposerSelectionBadge(number: selection.number(of: entry.id), tint: tint ?? MeeshyColors.brandPrimary)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.manifest.shownName).lineLimit(1)
                Text(KernelEntryDetail.text(entry.manifest)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .modifier(KernelUnderWayMark(entry: entry, place: .line))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .modifier(KernelItemTouch(entry: entry, isSelecting: selection.isActive, onTouch: { onTouch(entry) }, onHold: { onHold(entry) }))
        .modifier(KernelRankAccessibility(number: selection.number(of: entry.id)))
    }

    /// Le contenu d'un son, en mémoire seulement ; un ancien y gagne sa durée.
    private func sound(of entry: KernelEntry, progress: @escaping @MainActor (Double) -> Void) async throws -> Data {
        do {
            let content = try await model.content(of: entry, progress: progress)
            await model.readMissing(of: entry, from: content)
            return content
        } catch {
            if !Task.isCancelled { model.handle(error) }
            throw error
        }
    }
}

extension KernelEntryList where More == EmptyView {
    init(model: KernelVaultModel, entries: [KernelEntry], selection: KernelSelection,
         onTouch: @escaping (KernelEntry) -> Void, onHold: @escaping (KernelEntry) -> Void) {
        self.init(model: model, entries: entries, selection: selection, onTouch: onTouch, onHold: onHold) { EmptyView() }
    }
}

/// Glisser une ligne pour la supprimer. La question vient d'abord : le bouton n'a pas le rôle destructif, qui retire la
/// ligne dès le toucher, et « Annuler » ne la ramenait pas.
struct KernelSwipeDelete: ViewModifier {
    let onDelete: (() -> Void)?
    /// Une entité qui peut appartenir à quelqu'un d'autre s'enlève du Kernel, elle ne se supprime pas.
    var takesOut = false

    func body(content: Content) -> some View {
        content.swipeActions(allowsFullSwipe: false) {
            if let onDelete {
                Button(action: onDelete) {
                    Label(takesOut ? KernelItemCopy.takeOut : KernelHomeCopy.delete, systemImage: takesOut ? KernelItemCopy.takeOutSymbol : "trash")
                }
                .tint(MeeshyColors.error)
            }
        }
    }
}

/// Le titre d'une section des listes du Kernel.
struct KernelListHeader: View {
    let title: String

    var body: some View {
        MeeshySectionHeader(title: title, size: .sheet)
            .listRowInsets(EdgeInsets(top: 0, leading: MeeshySpacing.lg, bottom: 0, trailing: MeeshySpacing.lg))
    }
}

/// Un refus se dit là où on a demandé.
struct KernelRefusalAlert: ViewModifier {
    @Binding var message: String?

    func body(content: Content) -> some View {
        content.alert(message ?? "", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button(String(localized: "kernel.close", defaultValue: "Fermer"), role: .cancel) {}
        }
    }
}

/// K59 — tuile d'un élément scellé : sa vignette, déchiffrée en mémoire et jamais écrite sur le disque ; une vidéo
/// porte sa durée. En sélection, sa pastille porte son rang (#22931).
struct KernelSealedTile: View {
    let entry: KernelEntry
    var isSelecting = false
    var number: Int?
    @State private var decoded: UIImage?
    @Environment(\.composerPanelTint) private var tint

    var body: some View {
        Color(.secondarySystemBackground)
            .aspectRatio(1, contentMode: .fit)
            .overlay { thumbnail }
            .clipped()
            .overlay(alignment: .bottomLeading) { durationBadge }
            .overlay {
                if isSelecting { ComposerSelectionCircle(number: number, tint: tint ?? MeeshyColors.brandPrimary) }
            }
            .opacity(isSelecting && number == nil ? 0.75 : 1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(entry.manifest.shownName)
            .modifier(KernelRankAccessibility(number: number))
            .task(id: [entry.id, entry.manifest.thumbnail == nil ? "" : "thumbnail"]) { await decodeIfEvicted() }
    }

    @ViewBuilder private var thumbnail: some View {
        if let image = decoded ?? KernelThumbnailCache.shared.image(for: entry.id) {
            Image(uiImage: image).resizable().scaledToFill()
        } else {
            Image(systemName: KernelCategoryLabel.icon(entry.row.category)).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private var durationBadge: some View {
        if entry.manifest.mimeType.hasPrefix("video/") {
            MediaDurationPill(seconds: entry.manifest.durationMs.map { Double($0) / 1000 })
                .padding(MediaDurationPill.inset)
        }
    }

    /// Le cache des vignettes est borné : une vignette évincée se redécode depuis le manifeste, hors du fil principal.
    private func decodeIfEvicted() async {
        guard KernelThumbnailCache.shared.image(for: entry.id) == nil, let data = entry.manifest.thumbnail else { return }
        guard let image = await Self.decode(data) else { return }
        KernelThumbnailCache.shared.store(image, for: entry.id)
        decoded = image
    }

    @concurrent nonisolated private static func decode(_ data: Data) async -> UIImage? {
        UIImage(data: data)?.preparingForDisplay()
    }
}

/// Un élément coché le dit, avec son rang.
struct KernelRankAccessibility: ViewModifier {
    let number: Int?

    func body(content: Content) -> some View {
        content
            .accessibilityValue(number.map { LocalizedNumber.exact($0) } ?? "")
            .accessibilityAddTraits(number == nil ? [] : .isSelected)
    }
}

/// Avant la première page : des tuiles vides, jamais un indicateur qui tourne.
struct KernelTilePlaceholders: View {
    var body: some View {
        LazyVGrid(columns: KernelTileGrid.columns, spacing: KernelTileGrid.spacing) {
            ForEach(0..<12, id: \.self) { _ in
                Color(.secondarySystemBackground).aspectRatio(1, contentMode: .fit)
            }
        }
        .padding(.horizontal, KernelTileGrid.margin)
        .frame(maxHeight: .infinity, alignment: .top)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(KernelHomeCopy.loading)
    }
}

/// Un filtre sans contenu : une ligne, rien de plus.
struct KernelEmptyFolder: View {
    var body: some View {
        MeeshyStateBlock(kind: .empty, title: KernelHomeCopy.empty, art: .none, size: .compact, announces: false)
            .frame(maxHeight: .infinity)
    }
}

/// La barre de la sélection (#23821) : Annuler · Ajouter (n) pour choisir (#22931) — rien ne part d'ici, les éléments
/// rejoignent la zone et l'envoi est celui de la barre ; Annuler · le compte · Exporter ·
/// Supprimer pour gérer.
struct KernelSelectionBar: View {
    let count: Int
    let sends: Bool
    let onCancel: () -> Void
    let onSend: () -> Void
    let onDelete: () -> Void
    var onExport: (() -> Void)?
    @State private var confirmsDelete = false

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            MeeshyButton(KernelHomeCopy.cancel, kind: .text, action: onCancel)
            Spacer(minLength: 0)
            if !sends {
                // Sans la place de la phrase, elle se dit plus petite, puis le nombre seul : elle se coupait sur trois lignes.
                ViewThatFits(in: .horizontal) {
                    Text(KernelHomeCopy.selected(count)).font(.subheadline.weight(.semibold))
                    Text(KernelHomeCopy.selected(count)).font(.caption.weight(.semibold))
                    Text(LocalizedNumber.exact(count)).font(.subheadline.weight(.semibold))
                }
                .layoutPriority(1)
                .lineLimit(1)
                .monospacedDigit()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(KernelHomeCopy.selected(count))
                Spacer(minLength: 0)
            }
            if sends {
                MeeshyButton(ComposerAddPanelVerbLaw.Action.attach(count: count).title, kind: .primary, disabledReason: count == 0 ? KernelHomeCopy.selectFirst : nil,
                             action: onSend)
                    .disabled(count == 0)
            } else {
                if let onExport {
                    MeeshyGlassButton(systemImage: "square.and.arrow.up", label: KernelExportCopy.export, size: .s44, tone: .theme, action: onExport)
                        .disabled(count == 0)
                }
                // Deux disques : à côté d'un bouton écrit, « n sélectionnés » ne tenait sur aucun iPhone.
                MeeshyGlassButton(systemImage: "trash", label: KernelHomeCopy.delete, kind: .destructive, size: .s44, action: { confirmsDelete = true })
                    .disabled(count == 0)
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility3)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.sm)
        .alert(KernelHomeCopy.deleteQuestion(count), isPresented: $confirmsDelete) {
            Button(KernelHomeCopy.delete, role: .destructive, action: onDelete)
            Button(KernelHomeCopy.cancel, role: .cancel) {}
        }
    }
}

/// K2 — les puces du Kernel ouvert : les filtres défilent, « Réglages » reste ÉPINGLÉE au bout, hors du
/// défilement, quelle que soit la largeur ou la taille du texte.
struct KernelHomeChipsBar: View {
    /// `nil` : la recherche porte partout, aucune puce n'est choisie.
    let selected: KernelHomeChip?
    let onShow: (KernelHomeChip) -> Void
    let onSettings: () -> Void
    var servesMessages = false
    var showsChats = false
    @Environment(\.meeshyPanelExit) private var exit
    @Environment(\.dynamicTypeSize) private var typeSize

    static let settingsIdentifier = "kernel.home.settings"

    /// Au plus grand texte, « Réglages » prend sa ligne : côte à côte, il ne restait aux filtres que de quoi montrer un bout
    /// de « Récents » (#26174).
    var body: some View {
        let stacks = typeSize.isAccessibilitySize
        let layout = stacks ? AnyLayout(VStackLayout(alignment: .trailing, spacing: MeeshySpacing.lg))
            : AnyLayout(HStackLayout(spacing: MeeshySpacing.xsPlus))
        layout {
            MeeshyChipRow(
                KernelHomeChip.scrolling(servesMessages: servesMessages, showsChats: showsChats).map(Self.chip),
                selection: selected.map { [$0] } ?? [],
                label: KernelHomeCopy.chips,
                surface: .theme,
                size: .compact,
                inset: MeeshySpacing.lg,
                onChange: { _, tapped in onShow(tapped) }
            )
            HStack(spacing: MeeshySpacing.xsPlus) {
                settings
                if let exit { MeeshyPanelExitButton(exit).modifier(DiscGlyphScale()) }
            }
        }
        .contentShape(Rectangle())
        .meeshyPanelTitleHandle()
    }

    private var settings: some View {
        MeeshyChipRow(
            KernelHomeChip.pinned.map(Self.chip),
            selection: [],
            label: KernelHomeCopy.settings,
            mode: .actions,
            layout: .equal,
            surface: .theme,
            size: .compact,
            onChange: { _, _ in },
            onAction: { _ in onSettings() }
        )
        .fixedSize()
        .padding(.trailing, exit == nil ? MeeshySpacing.lg : 0)
    }

    private static func chip(_ chip: KernelHomeChip) -> MeeshyChip<KernelHomeChip> {
        MeeshyChip(id: chip, title: chip.title, accessibilityIdentifier: chip == .settings ? settingsIdentifier : nil)
    }
}

extension KernelHomeChip {
    @MainActor var title: String {
        switch self {
        case .recents: KernelHomeCopy.recents
        case .chats: KernelShelfCopy.folder
        case .messages: KernelKeptCopy.folder
        case .publications: KernelBookmarkCopy.folder
        case .communities: KernelBookmarkCopy.communities
        case .settings: KernelHomeCopy.settings
        case .images, .videos, .documents, .music: folder.map(KernelCategoryLabel.title) ?? ""
        }
    }
}

enum KernelHomeCopy {
    static var exit: String { String(localized: "kernel.home.exit", defaultValue: "Sortir") }
    static var settings: String { String(localized: "kernel.home.settings", defaultValue: "Réglages") }
    static var chips: String { String(localized: "kernel.home.chips", defaultValue: "Dossiers du Kernel") }
    static var recents: String { String(localized: "kernel.home.recents", defaultValue: "Récents") }
    static var files: String { String(localized: "dashboard.content.files", defaultValue: "Fichiers") }
    static var send: String { String(localized: "kernel.send", defaultValue: "Envoyer") }
    static var delete: String { String(localized: "kernel.delete", defaultValue: "Supprimer") }
    static var cancel: String { String(localized: "kernel.selection.cancel", defaultValue: "Annuler") }
    static var select: String { String(localized: "kernel.selection.select", defaultValue: "Sélectionner") }
    static var selectFirst: String { String(localized: "kernel.selection.empty", defaultValue: "Touche les éléments à choisir") }
    static var empty: String { String(localized: "kernel.category.empty", defaultValue: "Rien ici pour l'instant") }
    static var loading: String { String(localized: "kernel.loading", defaultValue: "Ouverture du Kernel") }
    static func selected(_ count: Int) -> String {
        String(localized: "kernel.selection.count", defaultValue: "\(count) sélectionnés")
    }
    /// La suppression est DÉFINITIVE (`deleteItem` efface les parts puis la ligne, aucune corbeille) : la question
    /// le dit, au singulier comme au pluriel (variantes du catalogue).
    static func deleteQuestion(_ count: Int) -> String {
        String(localized: "kernel.selection.deleteForever",
               defaultValue: "Supprimer définitivement \(count) éléments du Kernel ? Sans récupération possible.")
    }
}
