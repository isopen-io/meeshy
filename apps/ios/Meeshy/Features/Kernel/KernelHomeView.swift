import MeeshySDK
import MeeshyUI
import SwiftUI

/// N7 — accueil du Kernel ouvert : quatre catégories, ajout, verrouillage, réglages.
struct KernelHomeView: View {
    @ObservedObject var model: KernelVaultModel
    var mode: KernelRootView.Mode = .browse
    @State private var adding = false
    @State private var settings = false

    var body: some View {
        List {
            Section {
                ForEach(KernelCategory.allCases) { category in
                    NavigationLink {
                        KernelCategoryView(model: model, category: category, mode: mode)
                    } label: {
                        row(category)
                    }
                }
            }
        }
        .navigationTitle(String(localized: "kernel.title", defaultValue: "My Kernel"))
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button { adding = true } label: { Image(systemName: "plus") }
                    .accessibilityLabel(String(localized: "kernel.add", defaultValue: "Ajouter au Kernel"))
                Menu {
                    Button { settings = true } label: { Label(String(localized: "kernel.settings", defaultValue: "Réglages du Kernel"), systemImage: "gearshape") }
                    Button { Task { await model.lock() } } label: { Label(String(localized: "kernel.lock", defaultValue: "Verrouiller"), systemImage: "lock.fill") }
                } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel(String(localized: "common.more", defaultValue: "Plus", bundle: .main))
            }
        }
        .sheet(isPresented: $adding) { KernelAddView(model: model) }
        .sheet(isPresented: $settings) { NavigationStack { KernelSettingsView(model: model) } }
    }

    private func row(_ category: KernelCategory) -> some View {
        HStack(spacing: 12) {
            Image(systemName: KernelCategoryLabel.icon(category)).frame(width: 28).foregroundStyle(MeeshyColors.indigo400)
                .accessibilityHidden(true)
            Text(KernelCategoryLabel.title(category))
            Spacer()
            if model.mode(of: category) == .ownCode && !model.isReadable(category) {
                Image(systemName: "lock.fill").foregroundStyle(.secondary)
                    .accessibilityLabel(String(localized: "kernel.category.ownCode", defaultValue: "Code propre"))
            } else {
                Text("\(model.count(of: category))").foregroundStyle(.secondary).monospacedDigit()
            }
        }
    }
}

/// N8 / N9 — une catégorie : grille (images, vidéos) ou liste (documents, musique).
struct KernelCategoryView: View {
    @ObservedObject var model: KernelVaultModel
    let category: KernelCategory
    var mode: KernelRootView.Mode = .browse
    @State private var viewing: KernelEntry?
    @State private var leaving: KernelEntry?
    @State private var adding = false

    var body: some View {
        Group {
            if !model.isReadable(category) {
                KernelUnlockView(model: model, info: KernelLockInfo(failures: 0, attemptsBeforeNextConsequence: 0, nextConsequenceIsDestroy: false, nextPause: 0, nextFailureDestroys: false), category: category) {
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
        .navigationTitle(KernelCategoryLabel.title(category))
        .task { if model.isReadable(category) { await model.loadEntries(category) } }
        .sheet(item: $viewing) { KernelViewerView(model: model, entry: $0) }
        .sheet(isPresented: $adding, onDismiss: { Task { await model.loadEntries(category) } }) { KernelAddView(model: model) }
        .confirmationDialog(String(localized: "kernel.leave.title", defaultValue: "Ce fichier quitte ton Kernel"),
                            isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }),
                            titleVisibility: .visible) {
            Button(String(localized: "kernel.leave.confirm", defaultValue: "Envoyer une copie")) { pick() }
        } message: {
            Text(String(localized: "kernel.leave.body", defaultValue: "Ton correspondant en recevra une copie. Dans une conversation qui n'est pas chiffrée de bout en bout, le serveur Meeshy pourra la lire."))
        }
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

    private func pick() {
        guard let entry = leaving, case .pick(let onPick) = mode else { return }
        leaving = nil
        Task {
            guard let data = try? await model.content(of: entry) else { return }
            onPick(KernelPickedItem(data: data, name: entry.manifest.name, mimeType: entry.manifest.mimeType))
        }
    }
}

/// K59 — tuile d'un élément scellé : vignette déchiffrée en mémoire, jamais sur disque.
struct KernelSealedTile: View {
    let entry: KernelEntry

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
        .frame(minWidth: 104, minHeight: 104)
        .clipped()
        .accessibilityLabel(entry.manifest.name)
    }
}
