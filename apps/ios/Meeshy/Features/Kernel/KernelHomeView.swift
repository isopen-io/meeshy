import MeeshySDK
import MeeshyUI
import SwiftUI

/// K2 / N7 — le Kernel ouvert : quatre dossiers et leur compte, « Ajouter au
/// Kernel », Réglages, Sortir. Aucun cadenas (#22450). La navigation vers un
/// dossier se fait EN PLACE : la même vue tient dans la page du panneau (sans
/// pile de navigation) comme dans la feuille de Réglages › Sécurité.
struct KernelHomeView: View {
    @ObservedObject var model: KernelVaultModel
    var mode: KernelRootView.Mode = .browse
    let onExit: () -> Void
    @State private var adding = false
    @State private var settings = false
    @State private var opened: KernelCategory?

    var body: some View {
        Group {
            if let opened {
                VStack(spacing: 0) {
                    folderHeader(opened)
                    KernelCategoryView(model: model, category: opened, mode: mode, onBack: { self.opened = nil })
                        .frame(maxHeight: .infinity)
                }
            } else {
                home
            }
        }
        .navigationTitle(String(localized: "kernel.title", defaultValue: "My Kernel"))
        .sheet(isPresented: $adding) { KernelAddView(model: model) }
        .sheet(isPresented: $settings) { NavigationStack { KernelSettingsView(model: model) } }
    }

    private var home: some View {
        VStack(spacing: MeeshySpacing.md) {
            ScrollView {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: MeeshySpacing.sm), GridItem(.flexible())], spacing: MeeshySpacing.sm) {
                    ForEach(KernelCategory.allCases) { category in
                        Button { opened = category } label: { KernelFolderCard(category: category, count: model.count(of: category)) }
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.top, MeeshySpacing.sm)
            }
            HStack(spacing: MeeshySpacing.sm) {
                MeeshyButton(String(localized: "kernel.add", defaultValue: "Ajouter au Kernel"), kind: .outline, width: .fill) { adding = true }
                Button { settings = true } label: {
                    Image(systemName: "gearshape")
                        .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                }
                .accessibilityLabel(String(localized: "kernel.settings", defaultValue: "Réglages du Kernel"))
                MeeshyButton(KernelHomeCopy.exit, kind: .text, action: onExit)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.sm)
        }
    }

    private func folderHeader(_ category: KernelCategory) -> some View {
        HStack {
            Button { opened = nil } label: {
                Label(KernelHomeCopy.back, systemImage: "chevron.backward")
                    .frame(minHeight: MeeshyControlSize.tapTarget)
            }
            Spacer(minLength: 0)
        }
        .overlay { Text(KernelCategoryLabel.title(category)).font(.headline).accessibilityAddTraits(.isHeader) }
        .padding(.horizontal, MeeshySpacing.lg)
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
        .confirmationDialog(exitNotice?.title ?? "",
                            isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }),
                            titleVisibility: .visible) {
            Button(String(localized: "kernel.leave.confirm", defaultValue: "Envoyer une copie")) { pick() }
        } message: {
            Text(exitNotice?.body ?? "")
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
