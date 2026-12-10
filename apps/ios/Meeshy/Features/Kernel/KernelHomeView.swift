import MeeshySDK
import MeeshyUI
import SwiftUI

/// K2 / N7 — le Kernel ouvert (#22450, planche `Meeshy-Kernel.dc.html`) : les
/// puces Tout · Images · Vidéos · Documents · Musique · Réglages, les quatre
/// dossiers et leur compte, la rangée « Récents », « Ajouter au Kernel » et
/// « Sortir ». Aucun cadenas. Un dossier s'ouvre EN PLACE sous son en-tête
/// « Kernel » (retour) + son nom (K3) : la vue tient dans la page du panneau
/// (sans pile de navigation) comme dans la feuille de Réglages › Sécurité.
struct KernelHomeView: View {
    @ObservedObject var model: KernelVaultModel
    var mode: KernelRootView.Mode = .browse
    let onExit: () -> Void
    @State private var adding = false
    @State private var settings = false
    @State private var opened: KernelCategory?
    @State private var viewing: KernelEntry?
    @State private var leaving: KernelEntry?
    @State private var recents: [KernelEntry] = []
    /// La clé des récents affichés : revenir d'un dossier sans rien changer ne relance aucune requête.
    @State private var recentsShownFor: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if let opened {
                VStack(spacing: MeeshySpacing.sm) {
                    folderHeader(opened)
                    KernelFolderPage(model: model, category: opened, mode: mode, onBack: { open(nil) })
                }
            } else {
                VStack(spacing: MeeshySpacing.sm) {
                    chips
                    home.frame(maxHeight: .infinity)
                }
            }
        }
        .frame(maxHeight: .infinity)
        .navigationTitle(String(localized: "kernel.title", defaultValue: "My Kernel"))
        .sheet(isPresented: $adding) { KernelAddView(model: model) }
        .sheet(isPresented: $settings) { NavigationStack { KernelSettingsView(model: model) } }
        .sheet(item: $viewing) { KernelViewerView(model: model, entry: $0) }
        .modifier(KernelPickExit(model: model, mode: mode, leaving: $leaving))
    }

    private func open(_ category: KernelCategory?) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { opened = category }
    }

    private func folderHeader(_ category: KernelCategory) -> some View {
        KernelFolderHeader(title: KernelCategoryLabel.title(category)) { open(nil) }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.top, MeeshySpacing.sm)
    }

    private var chips: some View {
        KernelHomeChipsBar(selected: KernelHomeChip.selected(opened: opened),
                           onOpen: open, onSettings: { settings = true })
            .padding(.top, MeeshySpacing.sm)
    }

    /// Ce qui change les récents : un compte, un dossier qui devient lisible ou change de code.
    private var recentsKey: String {
        KernelCategory.allCases
            .map { "\(model.count(of: $0)).\(model.isReadable($0)).\(model.mode(of: $0))" }
            .joined(separator: "|")
    }

    private var home: some View {
        VStack(spacing: MeeshySpacing.md) {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: MeeshySpacing.sm), GridItem(.flexible())], spacing: MeeshySpacing.sm) {
                        // Entrées construites dans le corps : le `ViewThatFits` du pied ne doit atteindre aucune fermeture de rangée.
                        let folders = KernelCategory.allCases.map { AsyncRenderRow(id: $0.id, content: folderButton($0)) }
                        ForEach(folders, content: asyncRenderRowContent)
                    }
                    if !recents.isEmpty { recentsRow }
                }
                .padding(.horizontal, MeeshySpacing.lg)
            }
            // Aux tailles d'accessibilité, les deux libellés ne tiennent plus côte à côte : ils s'empilent
            // plutôt que d'élargir la page au-delà du panneau. Le libellé d'un `MeeshyButton` ne passe jamais à
            // la ligne : au-delà d'AX3, « Ajouter au Kernel » ne tient plus dans la largeur d'un iPhone (#22933).
            ViewThatFits(in: .horizontal) {
                HStack(spacing: MeeshySpacing.sm) { addButton; exitButton }
                VStack(spacing: MeeshySpacing.xs) { addButton; exitButton }
            }
            .dynamicTypeSize(...DynamicTypeSize.accessibility3)
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.sm)
        }
        .task(id: recentsKey) { await loadRecents() }
    }

    private func folderButton(_ category: KernelCategory) -> some View {
        Button { open(category) } label: {
            KernelFolderCard(category: category, count: model.count(of: category))
        }
        .buttonStyle(.plain)
    }

    private func recentTile(_ entry: KernelEntry) -> some View {
        Button { touch(entry) } label: {
            KernelSealedTile(entry: entry, minimumSide: 0)
                .aspectRatio(1, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private var addButton: some View {
        MeeshyButton(String(localized: "kernel.add", defaultValue: "Ajouter au Kernel"), kind: .outline, width: .fill) { adding = true }
    }

    private var exitButton: some View {
        MeeshyButton(KernelHomeCopy.exit, kind: .text, action: onExit)
    }

    private var recentsRow: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(KernelHomeCopy.recents)
                .font(.caption.weight(.bold))
                .textCase(.uppercase)
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.xs), count: KernelRecents.limit),
                      spacing: MeeshySpacing.xs) {
                ForEach(recents.map { AsyncRenderRow(id: $0.id, content: recentTile($0)) }, content: asyncRenderRowContent)
            }
        }
    }

    private func loadRecents() async {
        let key = recentsKey
        guard key != recentsShownFor else { return }
        let loaded = await model.recentEntries()
        guard !Task.isCancelled else { return }
        recents = loaded
        recentsShownFor = key
    }

    /// Parcourir : la visionneuse. Choisir : l'avertissement de sortie (S7), sans détour par le dossier.
    private func touch(_ entry: KernelEntry) {
        if case .pick = mode { leaving = entry } else { viewing = entry }
    }
}

/// K3 — l'en-tête d'un dossier ouvert : « ‹ Kernel » ramène à l'accueil, le
/// nom du dossier est l'en-tête que VoiceOver annonce. Trois colonnes (retour ·
/// titre · réplique invisible du retour) pour un titre vraiment centré ; quand
/// le titre n'y tient pas (nom traduit long, tailles d'accessibilité), il passe
/// à côté du retour et se tronque, sans jamais le recouvrir.
struct KernelFolderHeader: View {
    let title: String
    let onBack: () -> Void

    static let backIdentifier = "kernel.folder.back"
    static let titleIdentifier = "kernel.folder.title"

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: MeeshySpacing.sm) {
                back
                heading.fixedSize().frame(maxWidth: .infinity)
                back.hidden().accessibilityHidden(true)
            }
            HStack(spacing: MeeshySpacing.sm) {
                back
                heading.frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private var back: some View {
        Button(action: onBack) {
            Label(KernelHomeCopy.back, systemImage: "chevron.backward")
                .lineLimit(1)
                .frame(minHeight: MeeshyControlSize.tapTarget)
        }
        .fixedSize()
        .accessibilityIdentifier(Self.backIdentifier)
    }

    private var heading: some View {
        Text(title)
            .font(.headline)
            .lineLimit(1)
            .truncationMode(.tail)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(Self.titleIdentifier)
    }
}

/// K2 — les puces du Kernel ouvert : celles qui filtrent défilent, « Réglages »
/// reste ÉPINGLÉE au bout, hors du défilement, quelle que soit la largeur ou
/// la taille du texte.
struct KernelHomeChipsBar: View {
    let selected: KernelHomeChip
    let onOpen: (KernelCategory?) -> Void
    let onSettings: () -> Void

    static let settingsIdentifier = "kernel.home.settings"

    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            MeeshyChipRow(
                KernelHomeChip.scrolling.map(Self.chip),
                selection: [selected],
                label: KernelHomeCopy.chips,
                surface: .theme,
                size: .compact,
                inset: MeeshySpacing.lg,
                onChange: { _, tapped in onOpen(tapped.opens) }
            )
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
            .padding(.trailing, MeeshySpacing.lg)
        }
    }

    private static func chip(_ chip: KernelHomeChip) -> MeeshyChip<KernelHomeChip> {
        switch chip {
        case .all: return MeeshyChip(id: chip, title: KernelHomeCopy.all)
        case .category(let category): return MeeshyChip(id: chip, title: KernelCategoryLabel.title(category))
        case .settings: return MeeshyChip(id: chip, title: KernelHomeCopy.settings, accessibilityIdentifier: settingsIdentifier)
        }
    }
}

/// S7 — choisir un élément du Kernel pour la composition passe par
/// l'avertissement de sortie : « Envoyer une copie », puis l'élément part,
/// déchiffré en mémoire. Un seul site pour les récents et les dossiers.
struct KernelPickExit: ViewModifier {
    @ObservedObject var model: KernelVaultModel
    let mode: KernelRootView.Mode
    @Binding var leaving: KernelEntry?

    func body(content: Content) -> some View {
        content.confirmationDialog(exitNotice?.title ?? "",
                                   isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }),
                                   titleVisibility: .visible) {
            Button(String(localized: "kernel.leave.confirm", defaultValue: "Envoyer une copie")) { pick() }
        } message: {
            Text(exitNotice?.body ?? "")
        }
    }

    private var exitNotice: KernelExitNotice? {
        guard case .pick(let exit, _) = mode else { return nil }
        return exit
    }

    private func pick() {
        guard let entry = leaving, case .pick(_, let onPick) = mode else { return }
        leaving = nil
        Task {
            do {
                let data = try await model.content(of: entry)
                onPick(KernelPickedItem(data: data, name: entry.manifest.name, mimeType: entry.manifest.mimeType))
            } catch {
                model.handle(error)
            }
        }
    }
}

/// K3 — un dossier ouvert sous son en-tête ; un dossier à code propre porte, à
/// son pied, la règle de verrouillage en quatre lignes.
struct KernelFolderPage: View {
    @ObservedObject var model: KernelVaultModel
    let category: KernelCategory
    var mode: KernelRootView.Mode = .browse
    let onBack: () -> Void

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            KernelCategoryView(model: model, category: category, mode: mode, onBack: onBack)
                .frame(maxHeight: .infinity)
            if KernelLockRules.isShown(for: model.mode(of: category)) && model.isReadable(category) {
                KernelLockRulesFooter()
                    .padding(.horizontal, MeeshySpacing.lg)
                .padding(.bottom, MeeshySpacing.sm)
            }
        }
        .id(category)
    }
}

/// Au pied d'un dossier à code propre : la carte entière quand elle tient, sinon (tailles d'accessibilité,
/// panneau bas) elle défile, plutôt que de pousser l'en-tête du dossier hors du panneau.
struct KernelLockRulesFooter: View {
    var body: some View {
        ViewThatFits(in: .vertical) {
            KernelLockRulesCard()
            ScrollView { KernelLockRulesCard() }
        }
    }
}

/// « Quand le Kernel se referme » — la planche K3, en quatre lignes.
struct KernelLockRulesCard: View {
    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(KernelHomeCopy.rulesTitle).font(.footnote.weight(.semibold)).accessibilityAddTraits(.isHeader)
            // Candidat d'un `ViewThatFits` (`KernelLockRulesFooter`) : les lignes se construisent dans le corps.
            ForEach(KernelLockRules.all.map { AsyncRenderRow(id: $0, content: line($0)) }, content: asyncRenderRowContent)
        }
        .padding(MeeshySpacing.mdPlus)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color(.secondarySystemBackground)))
        .accessibilityElement(children: .combine)
    }

    private func line(_ rule: KernelLockRules) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.sm) {
            Circle().fill(rule.tint).frame(width: 10, height: 10).accessibilityHidden(true)
            Text(rule.text).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Un dossier du Kernel ouvert : son icône, son nom, son compte.
struct KernelFolderCard: View {
    let category: KernelCategory
    let count: Int

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Image(systemName: KernelCategoryLabel.icon(category))
                .foregroundStyle(.white)
                .frame(width: 30, height: 30)
                .background(RoundedRectangle(cornerRadius: 8).fill(KernelCategoryLabel.tint(category)))
                .accessibilityHidden(true)
            Text(KernelCategoryLabel.title(category)).font(.subheadline.weight(.semibold))
            Text(KernelHomeCopy.items(count)).font(.caption).foregroundStyle(.secondary)
        }
        .padding(MeeshySpacing.mdPlus)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color(.secondarySystemBackground)))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

enum KernelHomeCopy {
    static var exit: String { String(localized: "kernel.home.exit", defaultValue: "Sortir") }
    static var back: String { String(localized: "kernel.home.back", defaultValue: "Kernel") }
    static var all: String { String(localized: "kernel.home.all", defaultValue: "Tout") }
    static var settings: String { String(localized: "kernel.home.settings", defaultValue: "Réglages") }
    static var chips: String { String(localized: "kernel.home.chips", defaultValue: "Dossiers du Kernel") }
    static var recents: String { String(localized: "kernel.home.recents", defaultValue: "Récents") }
    static var rulesTitle: String { String(localized: "kernel.rules.title", defaultValue: "Quand le Kernel se referme") }
    static func items(_ count: Int) -> String {
        count == 1
            ? String(localized: "kernel.home.item", defaultValue: "1 élément")
            : String(localized: "kernel.home.items", defaultValue: "\(count) éléments")
    }
}

/// N8 / N9 — une catégorie : grille (images, vidéos) ou liste (documents, musique).
struct KernelCategoryView: View {
    @ObservedObject var model: KernelVaultModel
    let category: KernelCategory
    var mode: KernelRootView.Mode = .browse
    /// « Annuler » du code d'un dossier : retour à l'accueil du Kernel, jamais la fermeture de l'hôte.
    let onBack: () -> Void
    @State private var viewing: KernelEntry?
    @State private var leaving: KernelEntry?
    @State private var adding = false

    var body: some View {
        Group {
            if !model.isReadable(category) {
                KernelUnlockView(model: model, info: model.lockInfo, category: category, onCancel: onBack) {
                    Task { await model.loadEntries(category) }
                }
            } else if (model.entries[category] ?? []).isEmpty {
                MeeshyStateBlock(kind: .empty, title: String(localized: "kernel.category.empty", defaultValue: "Rien ici pour l'instant"),
                                 primary: addAction, art: .none)
            } else if category == .image || category == .video {
                grid
            } else {
                list
            }
        }
        .task { if model.isReadable(category) { await model.loadEntries(category) } }
        // K3 — un dossier à code propre reste ouvert une minute après qu'on en est sorti.
        .onAppear { model.categoryEntered(category) }
        .onDisappear { model.categoryLeft(category) }
        .sheet(item: $viewing) { KernelViewerView(model: model, entry: $0) }
        .sheet(isPresented: $adding, onDismiss: { Task { await model.loadEntries(category) } }) { KernelAddView(model: model) }
        .modifier(KernelPickExit(model: model, mode: mode, leaving: $leaving))
    }

    private var grid: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 2)], spacing: 2) {
                ForEach(model.entries[category] ?? []) { entry in
                    Button { touch(entry) } label: { KernelSealedTile(entry: entry) }
                        .buttonStyle(.plain)
                        .contextMenu { Button(role: .destructive) { Task { await model.delete(entry) } } label: { Label(String(localized: "kernel.delete", defaultValue: "Supprimer"), systemImage: "trash") } }
                }
            }
        }
    }

    private var list: some View {
        List(model.entries[category] ?? []) { entry in
            Button { touch(entry) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.manifest.name).lineLimit(1)
                    Text(MediaFormat.bytes(Int64(entry.manifest.plainSize)))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .swipeActions { Button(role: .destructive) { Task { await model.delete(entry) } } label: { Label(String(localized: "kernel.delete", defaultValue: "Supprimer"), systemImage: "trash") } }
        }
    }

    /// La sortie d'une catégorie vide : y ajouter un fichier, que l'on parcoure le Kernel ou que l'on y choisisse.
    private var addAction: MeeshyStateBlockAction {
        MeeshyStateBlockAction(title: String(localized: "kernel.add", defaultValue: "Ajouter au Kernel"), systemImage: "plus") { adding = true }
    }

    private func touch(_ entry: KernelEntry) {
        if case .pick = mode { leaving = entry } else { viewing = entry }
    }

}

/// K59 — tuile d'un élément scellé : vignette déchiffrée en mémoire, jamais sur disque.
struct KernelSealedTile: View {
    let entry: KernelEntry
    var minimumSide: CGFloat = 104

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            if let image = KernelThumbnailCache.shared.image(for: entry.id) {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Rectangle().fill(Color(.secondarySystemBackground))
                    .overlay(Image(systemName: KernelCategoryLabel.icon(entry.row.category)).foregroundStyle(.secondary))
            }
            if let ms = entry.manifest.durationMs {
                Text(MediaFormat.duration(Double(ms) / 1000))
                    .font(.caption2.monospacedDigit()).padding(MeeshySpacing.xs).foregroundStyle(.white)
            }
        }
        .frame(minWidth: minimumSide, minHeight: minimumSide)
        .clipped()
        .accessibilityLabel(entry.manifest.name)
    }
}
