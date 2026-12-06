import MeeshySDK
import MeeshyUI
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// S2 — la feuille « Sources » : une sélection, quatre origines.
/// Scènes (mes stories, réels, publications), Pellicule, Conversations, Kernel.
/// Chaque choix arrive à l'hôte sous forme de fichiers temporaires prêts à
/// joindre ; l'hôte les fait passer par son pipeline habituel.
struct SourcesSheet: View {
    enum Source: String, CaseIterable, Identifiable {
        case scenes, cameraRoll, conversations, kernel
        var id: String { rawValue }
        var title: String {
            switch self {
            case .scenes: return String(localized: "sources.scenes", defaultValue: "Scènes")
            case .cameraRoll: return String(localized: "sources.cameraRoll", defaultValue: "Pellicule")
            case .conversations: return String(localized: "sources.conversations", defaultValue: "Conversations")
            case .kernel: return String(localized: "sources.kernel", defaultValue: "Kernel")
            }
        }
    }

    let onPick: ([URL]) -> Void
    @StateObject private var kernel = KernelVaultModel()
    @State private var source: Source = .scenes
    @State private var importingFiles = false
    @Environment(\.dismiss) private var dismiss

    private var sources: [Source] {
        Source.allCases.filter { $0 != .kernel || kernel.isAvailable }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker(String(localized: "sources.title", defaultValue: "Sources"), selection: $source) {
                    ForEach(sources) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .padding()
                content.frame(maxHeight: .infinity)
            }
            .navigationTitle(String(localized: "sources.title", defaultValue: "Sources"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() } }
                // Le sélecteur de fichiers du système reste à un geste : la feuille remplace l'ancienne porte « Fichier ».
                ToolbarItem(placement: .primaryAction) {
                    Button { importingFiles = true } label: { Label(String(localized: "sources.files", defaultValue: "Fichiers"), systemImage: "folder") }
                }
            }
            .fileImporter(isPresented: $importingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result { finish(urls) }
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch source {
        case .scenes: SceneSourceView(onPick: finish, exits: exits)
        case .cameraRoll: CameraRollSourceView(onPick: finish)
        case .conversations: ConversationSourceView(onPick: finish, exits: exits)
        case .kernel:
            KernelRootView(model: kernel, mode: .pick { item in
                if let url = SourceFiles.write(item.data, name: item.name) { finish([url]) }
            })
        }
    }

    private var exits: SourcesExits {
        SourcesExits(browseFiles: { importingFiles = true }, cameraRoll: { source = .cameraRoll })
    }

    private func finish(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        onPick(urls)
        dismiss()
    }
}

// MARK: - Ce que la feuille montre, selon ce qu'elle sait (#22098)
//
// Une seule loi décide : le squelette pendant le chargement, l'erreur toujours avec « Réessayer », le vide toujours
// avec une sortie vers les Fichiers. Un bloc sans sortie ne se dessine pas, et en DEBUG il faisait tomber l'app.

/// Où en est une origine : en chargement, servie, ou en échec (réseau absent ou panne en face).
nonisolated enum SourcesPhase<Item> {
    case loading
    case loaded([Item])
    case failed(isOffline: Bool)

    /// Une origine s'ouvre en chargement, jamais vide : le vide se constate, il ne se présume pas.
    static var initial: SourcesPhase { .loading }

    var items: [Item] {
        guard case .loaded(let items) = self else { return [] }
        return items
    }

    /// Un échec ne retire jamais ce qui est déjà servi : il ne s'affiche que sur un écran sans contenu.
    func failing(isOffline: Bool) -> SourcesPhase {
        items.isEmpty ? .failed(isOffline: isOffline) : self
    }
}

nonisolated extension SourcesPhase: Equatable where Item: Equatable {}

/// Les sorties d'un bloc : relancer, ouvrir les Fichiers du système, passer à la pellicule.
nonisolated enum SourcesExit: Equatable, Sendable {
    case retry
    case browseFiles
    case cameraRoll
}

/// Le bloc d'état d'une origine : son genre, sa forme et ses sorties — la primaire toujours présente.
nonisolated struct SourcesBlock: Equatable, Sendable {
    let kind: MeeshyStateBlockKind
    let size: MeeshyStateBlockSize
    let primary: SourcesExit
    let secondary: SourcesExit?
}

/// Ce que l'origine dessine : le squelette, son contenu, ou un bloc d'état.
nonisolated enum SourcesBlockPlan: Equatable, Sendable {
    case skeleton
    case content
    case block(SourcesBlock)

    /// `query` n'est donné que par une origine qui cherche : tant qu'il est vide, une invite compacte mène aux Fichiers.
    static func resolve<Item>(phase: SourcesPhase<Item>, query: String? = nil) -> SourcesBlockPlan {
        if let query, query.trimmingCharacters(in: .whitespaces).isEmpty {
            return .block(SourcesBlock(kind: .empty, size: .compact, primary: .browseFiles, secondary: nil))
        }
        switch phase {
        case .loading:
            return .skeleton
        case .failed(let isOffline):
            return .block(SourcesBlock(kind: isOffline ? .offline : .error, size: .regular, primary: .retry, secondary: nil))
        case .loaded(let items) where items.isEmpty:
            return .block(SourcesBlock(kind: .empty, size: .regular, primary: .browseFiles, secondary: .cameraRoll))
        case .loaded:
            return .content
        }
    }
}

/// Les gestes que la feuille confie à ses origines.
struct SourcesExits {
    let browseFiles: () -> Void
    let cameraRoll: () -> Void
}

/// Le bloc d'état d'une origine, dessiné par le kit : chaque sortie nommée a son effet.
private struct SourcesStateBlock: View {
    let block: SourcesBlock
    let emptyTitle: String
    let exits: SourcesExits
    let retry: () -> Void

    var body: some View {
        MeeshyStateBlock(kind: block.kind, title: title,
                         primary: action(block.primary),
                         secondary: block.secondary.map(action),
                         art: .none,
                         size: block.size)
            .padding(.horizontal, block.size == .compact ? MeeshySpacing.lg : 0)
    }

    private var title: String {
        switch block.kind {
        case .offline: return String(localized: "sources.offline", defaultValue: "Pas de connexion")
        case .error: return String(localized: "sources.error", defaultValue: "Impossible de charger tes médias")
        default: return emptyTitle
        }
    }

    private func action(_ exit: SourcesExit) -> MeeshyStateBlockAction {
        switch exit {
        case .retry:
            return MeeshyStateBlockAction(title: String(localized: "common.retry", defaultValue: "Réessayer"),
                                          systemImage: "arrow.clockwise", perform: retry)
        case .browseFiles:
            return MeeshyStateBlockAction(title: String(localized: "sources.browseFiles", defaultValue: "Parcourir les fichiers"),
                                          systemImage: "folder", perform: exits.browseFiles)
        case .cameraRoll:
            return MeeshyStateBlockAction(title: String(localized: "sources.cameraRoll", defaultValue: "Pellicule"),
                                          systemImage: "photo.on.rectangle", perform: exits.cameraRoll)
        }
    }
}

/// La grille des Scènes en attente : la silhouette des tuiles qui arrivent.
private struct SourcesSkeletonGrid: View {
    static let columns = [GridItem(.adaptive(minimum: 104), spacing: 2)]

    var body: some View {
        ScrollView {
            LazyVGrid(columns: Self.columns, spacing: 2) {
                ForEach(0..<9, id: \.self) { _ in MeeshySkeleton(shape: .card(aspect: 104.0 / 140.0, radius: 0)) }
            }
        }
        .scrollDisabled(true)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "sources.loading", defaultValue: "Chargement des médias"))
    }
}

/// La liste des fichiers cherchés en attente.
private struct SourcesSkeletonRows: View {
    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            ForEach(0..<6, id: \.self) { _ in MeeshySkeleton(shape: .line(widthRatio: 0.7)) }
            Spacer(minLength: 0)
        }
        .padding()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "sources.loading", defaultValue: "Chargement des médias"))
    }
}

/// Fichiers temporaires remis à l'hôte (protection complète, effacés par le pipeline d'import).
enum SourceFiles {
    static func write(_ data: Data, name: String) -> URL? {
        let url = destination(for: name)
        do {
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            return url
        } catch {
            return nil
        }
    }

    static func move(_ temporary: URL, name: String) -> URL? {
        let url = destination(for: name)
        do {
            try FileManager.default.moveItem(at: temporary, to: url)
            try (url as NSURL).setResourceValue(URLFileProtection.complete, forKey: .fileProtectionKey)
            return url
        } catch {
            return nil
        }
    }

    private static func destination(for name: String) -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("sources", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("\(UUID().uuidString.prefix(6))-\(name.replacingOccurrences(of: "/", with: "_"))")
    }

    static func download(_ urlString: String, name: String) async -> URL? {
        guard let remote = MeeshyConfig.resolveMediaURL(urlString) else { return nil }
        var request = URLRequest(url: remote)
        if let token = APIClient.shared.currentTokens().auth { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        // Téléchargé vers un fichier, jamais rapatrié entier en mémoire (#9863).
        guard let (temporary, _) = try? await URLSession.shared.download(for: request) else { return nil }
        return move(temporary, name: name)
    }
}

/// S3 — mes Scènes : Stories · Réels · Publications, chaque média avec sa date d'origine.
struct SceneSourceView: View {
    let onPick: ([URL]) -> Void
    let exits: SourcesExits
    @State private var kind: KernelService.SceneKind = .story
    @State private var phase: SourcesPhase<KernelService.SceneMedia> = .initial

    var body: some View {
        VStack(spacing: 8) {
            Picker("", selection: $kind) {
                Text(String(localized: "sources.scenes.stories", defaultValue: "Stories")).tag(KernelService.SceneKind.story)
                Text(String(localized: "sources.scenes.reels", defaultValue: "Réels")).tag(KernelService.SceneKind.reel)
                Text(String(localized: "sources.scenes.posts", defaultValue: "Publications")).tag(KernelService.SceneKind.post)
            }
            .pickerStyle(.segmented).padding(.horizontal)
            switch SourcesBlockPlan.resolve(phase: phase) {
            case .skeleton:
                SourcesSkeletonGrid()
            case .block(let block):
                SourcesStateBlock(block: block, emptyTitle: String(localized: "sources.scenes.empty", defaultValue: "Aucun média dans tes Scènes"),
                                  exits: exits, retry: { Task { await load() } })
                    .frame(maxHeight: .infinity)
            case .content:
                ScrollView {
                    LazyVGrid(columns: SourcesSkeletonGrid.columns, spacing: 2) {
                        ForEach(phase.items) { media in
                            Button { Task { await pick(media) } } label: { SceneTile(media: media) }.buttonStyle(.plain)
                        }
                    }
                }
            }
        }
        .task(id: kind) {
            phase = .initial
            await load()
        }
    }

    private func load() async {
        if case .failed = phase { phase = .initial }
        do {
            phase = .loaded(try await KernelService.shared.sceneMedia(kind: kind, cursor: nil).items)
        } catch is CancellationError {
            return
        } catch {
            phase = phase.failing(isOffline: ProfileLoadFailure.classify(error) == .offline)
        }
    }

    private func pick(_ media: KernelService.SceneMedia) async {
        let ext = UTType(mimeType: media.mimeType)?.preferredFilenameExtension ?? "bin"
        let name = media.originalName ?? "\(media.origin.type.lowercased())-\(media.id).\(ext)"
        if let url = await SourceFiles.download(media.fileUrl, name: name) { onPick([url]) }
    }
}

private struct SceneTile: View {
    let media: KernelService.SceneMedia

    var body: some View {
        ZStack(alignment: .topLeading) {
            AsyncImage(url: MeeshyConfig.resolveMediaURL(media.thumbnailUrl ?? media.fileUrl)) { image in
                image.resizable().scaledToFill()
            } placeholder: { Color(.secondarySystemBackground) }
            Text(media.origin.createdAt.formatted(.dateTime.day().month(.abbreviated)))
                .font(.caption2.weight(.semibold)).padding(MeeshySpacing.xs)
                .background(.ultraThinMaterial, in: Capsule()).padding(MeeshySpacing.xs)
        }
        .frame(minWidth: 104, minHeight: 140)
        .clipped()
        .accessibilityLabel(String(localized: "sources.scenes.tile", defaultValue: "Média du \(media.origin.createdAt.formatted(date: .abbreviated, time: .omitted))"))
    }
}

/// S4 — la pellicule, par la photothèque système.
struct CameraRollSourceView: View {
    let onPick: ([URL]) -> Void
    @State private var selection: [PhotosPickerItem] = []

    var body: some View {
        VStack(spacing: 16) {
            PhotosPicker(selection: $selection, maxSelectionCount: 10, matching: .any(of: [.images, .videos]),
                         preferredItemEncoding: .current) {
                Label(String(localized: "sources.cameraRoll.open", defaultValue: "Choisir dans la pellicule"), systemImage: "photo.on.rectangle")
            }
            .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .adaptiveOnChange(of: selection) { _, items in Task { await load(items) } }
    }

    private func load(_ items: [PhotosPickerItem]) async {
        var urls: [URL] = []
        for item in items {
            let declared = item.supportedContentTypes.first
            guard let staged = await ComposerPhotoLibraryStaging.file(for: item, declaredType: declared) else { continue }
            if let url = SourceFiles.move(staged, name: "pellicule.\(staged.pathExtension)") { urls.append(url) }
        }
        selection = []
        onPick(urls)
    }
}

/// S5 — les médias de toutes mes conversations, par leur nom (`GET /attachments/search`).
/// Le contenu protégé (vue unique, éphémère, flouté, chiffré) n'y figure jamais.
struct ConversationSourceView: View {
    let onPick: ([URL]) -> Void
    let exits: SourcesExits
    @State private var query = ""
    @State private var phase: SourcesPhase<Item> = .loaded([])

    /// La page que sert `GET /attachments/search` : `{ attachments: [...] }`, jamais un tableau nu.
    nonisolated struct Page: Decodable, Sendable {
        let attachments: [Item]
    }

    nonisolated struct Item: Decodable, Identifiable, Sendable {
        let id: String
        let originalName: String?
        let mimeType: String
        let fileUrl: String
        let thumbnailUrl: String?
    }

    var body: some View {
        Group {
            switch SourcesBlockPlan.resolve(phase: phase, query: query) {
            case .skeleton:
                SourcesSkeletonRows()
            case .block(let block):
                SourcesStateBlock(block: block, emptyTitle: block.size == .compact
                                    ? String(localized: "sources.conversations.hint", defaultValue: "Cherche un fichier de tes conversations par son nom")
                                    : String(localized: "sources.conversations.noResult", defaultValue: "Aucun fichier à ce nom"),
                                  exits: exits, retry: { Task { await search(debounced: false) } })
                    .frame(maxHeight: .infinity, alignment: block.size == .compact ? .top : .center)
                    .padding(.top, block.size == .compact ? MeeshySpacing.lg : 0)
            case .content:
                List(phase.items) { item in
                    Button { Task { if let url = await SourceFiles.download(item.fileUrl, name: item.originalName ?? item.id) { onPick([url]) } } } label: {
                        Label(item.originalName ?? item.id, systemImage: item.mimeType.hasPrefix("image/") ? "photo" : item.mimeType.hasPrefix("video/") ? "video" : "doc")
                    }
                }
            }
        }
        .searchable(text: $query)
        .task(id: query) { await search(debounced: true) }
    }

    private func search(debounced: Bool) async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { phase = .loaded([]); return }
        // Anti-rebond : la frappe suivante annule cette tâche.
        if phase.items.isEmpty { phase = .initial }
        if debounced { do { try await Task.sleep(for: .milliseconds(300)) } catch { return } }
        do {
            let response: APIResponse<Page> = try await APIClient.shared.request(
                AttachmentsEndpoint.search, queryItems: [URLQueryItem(name: "q", value: q), URLQueryItem(name: "limit", value: "50")])
            phase = .loaded(response.data.attachments)
        } catch is CancellationError {
            return
        } catch {
            phase = phase.failing(isOffline: ProfileLoadFailure.classify(error) == .offline)
        }
    }
}
