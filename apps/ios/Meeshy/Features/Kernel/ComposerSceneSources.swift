import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Ce qu'une scène prend de Meeshy et du Kernel** (#23019, écrans C2 et C3) : les fichiers passés par Meeshy, l'espace
/// Meeshy et le coffre, servis en ligne par les pages de la conversation. Tout arrive à l'hôte sous forme de fichiers à lui.
extension ComposerAddPanelWiring {
    /// Sans relais d'ajout (`onAdd`), rien ne change : l'onglet Meeshy reste la porte des fichiers.
    @MainActor
    func servingSceneSources(files: ComposerRecentFilesModel, selection: Binding<ComposerDrawerSelection>,
                             hasKernelClient: Bool = KernelOpaqueProvider.isEmbedded,
                             isPreparing: Bool = false,
                             onKernelPick: @escaping @MainActor (KernelPickEvent) -> Void) -> ComposerAddPanelWiring {
        guard let onAdd else { return self }
        var served = self
        let pages = ComposerDrawerInlinePages.scene(isPreparing: isPreparing, onPick: onAdd, onKernelPick: onKernelPick)
        served.inline = pages
        served.wired.sources = pages.serves(.meeshy)
        served.wired.kernel = ComposerKernelTab.isServed(servedInline: pages.serves(.kernel), hasClient: hasKernelClient,
                                                         verdict: selection.wrappedValue.kernelVerdict)
        served.files = .bar(offer: served.wired, model: files, onIngest: { onAdd($0.compactMap(\.fileURL)) }, onInteraction: nil)
        var meeshy = ComposerMeeshyWiring.bar(offer: served.wired, selection: selection)
        // Les liens sont ceux d'une conversation : une scène n'en tient aucune (loi 3).
        meeshy?.space.removeAll { $0 == .links }
        served.meeshy = meeshy
        return served
    }
}

nonisolated extension ComposerIngest {
    var fileURL: URL? {
        guard case .file(let url, _, _) = self else { return nil }
        return url
    }
}

extension ComposerDrawerInlinePages {
    nonisolated static let sceneTabs: Set<ComposerDrawerTab> = [.meeshy, .kernel]

    static func scene(isPreparing: Bool, onPick: @escaping ([URL]) -> Void,
                      onKernelPick: @escaping @MainActor (KernelPickEvent) -> Void) -> ComposerDrawerInlinePages {
        ComposerDrawerInlinePages(page: { tab in
            switch tab {
            case .meeshy: ComposerBarSlot.erase(SourcesSheet(onPick: onPick))
            case .kernel: ComposerBarSlot.erase(SceneKernelPage(isPreparing: isPreparing, onKernelPick: onKernelPick))
            default: nil
            }
        }, served: sceneTabs, identity: Identity(parts: ["scene", isPreparing ? "prépare" : ""]))
    }
}

/// Le coffre sous sa loi de sortie, dite avant de poser (C2).
struct SceneKernelPage: View {
    let isPreparing: Bool
    let onKernelPick: @MainActor (KernelPickEvent) -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: MeeshySpacing.xs) {
                if isPreparing { ProgressView().controlSize(.small) }
                Text(Self.exitWarning)
                    .font(MeeshyFont.relative(MeeshyFont.captionSize))
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xs)
            .accessibilityElement(children: .combine)
            MyKernelPage(onKernelPick: onKernelPick)
        }
    }

    static var exitWarning: String {
        String(localized: "composer.scene.kernelExit", defaultValue: "Ces fichiers quittent ton Kernel. Tes lecteurs en verront une copie.", bundle: .main)
    }
}

/// **Un choix dans le Kernel se pose d'un seul geste** : les pièces annoncées s'attendent, puis partent ensemble. Une
/// pièce illisible ne retient pas les autres ; sortir du Kernel avant la dernière ne pose rien (#22931).
nonisolated struct SceneKernelArrivals: Sendable {
    private var awaited: [String] = []
    private var arrived: [String: KernelPickedItem] = [:]

    var isWaiting: Bool { !awaited.isEmpty }

    /// Les pièces à poser quand la dernière attendue est là, dans l'ordre du choix ; `nil` tant qu'il en manque.
    mutating func receive(_ event: KernelPickEvent) -> [KernelPickedItem]? {
        switch event {
        case .started(let start):
            if !awaited.contains(start.id) { awaited.append(start.id) }
            return nil
        case .progressed:
            return nil
        case .delivered(let id, let item):
            guard awaited.contains(id) else { return nil }
            arrived[id] = item
        case .failed(let id):
            awaited.removeAll { $0 == id }
        case .left(let id):
            if awaited.contains(id) { self = SceneKernelArrivals() }
            return nil
        }
        guard !awaited.isEmpty, arrived.count == awaited.count else { return nil }
        defer { self = SceneKernelArrivals() }
        return awaited.compactMap { arrived[$0] }
    }
}

/// Les copies protégées d'un choix du Kernel : la seule écriture en clair, faite au moment de poser. Un refus se dit.
enum SceneKernelExit {
    static func files(of items: [KernelPickedItem], owner: String? = AuthManager.shared.activeAccountId,
                      account: @MainActor () -> String? = { AuthManager.shared.activeAccountId },
                      refused: @MainActor (String) -> Void = { FeedbackToastManager.shared.showError($0) }) async -> [URL] {
        let report = await ComposerFileImporter.importInBackground(FileImportRequest(urls: [], kernelExits: items))
        guard let kept = ComposerFileImporter.settle(report, isCancelled: Task.isCancelled || account() != owner) else { return [] }
        if let issue = kept.issues.first { refused(issue.message) }
        return kept.copies.map(\.tempURL)
    }
}

/// Les fichiers de Meeshy et du Kernel entrent comme ceux de l'importateur — un son devient un son de la scène —, puis
/// leurs copies de passage s'effacent.
enum SceneFilesIntake {
    @discardableResult
    static func enter(_ files: [URL], preparing: () -> Void, ingest: @escaping @MainActor ([URL]) async -> Void) -> Task<Void, Never> {
        preparing()
        return Task {
            await ingest(files)
            files.forEach { try? FileManager.default.removeItem(at: $0) }
        }
    }
}
