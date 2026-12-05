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
        case .scenes: SceneSourceView(onPick: finish)
        case .cameraRoll: CameraRollSourceView(onPick: finish)
        case .conversations: ConversationSourceView(onPick: finish)
        case .kernel:
            KernelRootView(model: kernel, mode: .pick { item in
                if let url = SourceFiles.write(item.data, name: item.name) { finish([url]) }
            })
        }
    }

    private func finish(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        onPick(urls)
        dismiss()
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
    @State private var kind: KernelService.SceneKind = .story
    @State private var items: [KernelService.SceneMedia] = []
    @State private var loading = false

    var body: some View {
        VStack(spacing: 8) {
            Picker("", selection: $kind) {
                Text(String(localized: "sources.scenes.stories", defaultValue: "Stories")).tag(KernelService.SceneKind.story)
                Text(String(localized: "sources.scenes.reels", defaultValue: "Réels")).tag(KernelService.SceneKind.reel)
                Text(String(localized: "sources.scenes.posts", defaultValue: "Publications")).tag(KernelService.SceneKind.post)
            }
            .pickerStyle(.segmented).padding(.horizontal)
            if items.isEmpty && !loading {
                MeeshyStateBlock(kind: .empty, title: String(localized: "sources.scenes.empty", defaultValue: "Aucun média dans tes Scènes"))
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 2)], spacing: 2) {
                        ForEach(items) { media in
                            Button { Task { await pick(media) } } label: { SceneTile(media: media) }.buttonStyle(.plain)
                        }
                    }
                }
            }
        }
        .task(id: kind) { await load() }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        items = (try? await KernelService.shared.sceneMedia(kind: kind, cursor: nil).items) ?? []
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
    @State private var query = ""
    @State private var results: [Item] = []

    struct Item: Decodable, Identifiable {
        let id: String
        let originalName: String?
        let mimeType: String
        let fileUrl: String
        let thumbnailUrl: String?
    }

    var body: some View {
        List(results) { item in
            Button { Task { if let url = await SourceFiles.download(item.fileUrl, name: item.originalName ?? item.id) { onPick([url]) } } } label: {
                Label(item.originalName ?? item.id, systemImage: item.mimeType.hasPrefix("image/") ? "photo" : item.mimeType.hasPrefix("video/") ? "video" : "doc")
            }
        }
        .overlay {
            if results.isEmpty {
                MeeshyStateBlock(kind: .empty, title: String(localized: "sources.conversations.hint", defaultValue: "Cherche un fichier de tes conversations par son nom"))
            }
        }
        .searchable(text: $query)
        .task(id: query) { await search() }
    }

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { results = []; return }
        // Anti-rebond : la frappe suivante annule cette tâche.
        do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
        let response: APIResponse<[Item]>? = try? await APIClient.shared.request(
            AttachmentsEndpoint.search, queryItems: [URLQueryItem(name: "q", value: q), URLQueryItem(name: "limit", value: "50")])
        results = response?.data ?? []
    }
}
