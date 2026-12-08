import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

/// S2 — la feuille « Sources » : une sélection, trois origines.
/// Scènes (mes stories, réels, publications), Conversations, Kernel. La pellicule a
/// sa porte dans le (+) : la feuille ne la redouble pas (#22001).
/// Chaque choix arrive à l'hôte sous forme de fichiers temporaires prêts à
/// joindre ; l'hôte les fait passer par son pipeline habituel.
struct SourcesSheet: View {
    enum Source: String, CaseIterable, Identifiable {
        case scenes, conversations, kernel
        var id: String { rawValue }
        var title: String {
            switch self {
            case .scenes: return String(localized: "sources.scenes", defaultValue: "Scènes")
            case .conversations: return String(localized: "sources.conversations", defaultValue: "Conversations")
            case .kernel: return String(localized: "sources.kernel", defaultValue: "Kernel")
            }
        }
    }

    let onPick: ([URL]) -> Void
    /// Un élément du Kernel part EN MÉMOIRE : rien n'est écrit en clair ici.
    let onKernelPick: (KernelPickedItem) -> Void
    /// Monté EN LIGNE dans l'onglet Meeshy du panneau d'ajout (#22694) : sans
    /// barre de navigation ; « Parcourir… » reste la seule feuille du système.
    var inline = false
    @StateObject private var kernel = KernelVaultModel()
    @State private var source: Source = .scenes
    @State private var kernelVerdict = GatewayCapabilityMemory.shared.verdict(.kernel)
    @State private var importingFiles = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.meeshySheetClose) private var hostClose
    /// La puce de l'onglet Meeshy (#22448) : posée, le panneau porte les filtres et la page ses sections.
    @Environment(\.composerMeeshyFilter) private var meeshyFilter

    private var sources: [Source] {
        KernelEntryAvailability.sources(kernelVerdict, hasClient: kernel.isAvailable)
    }

    var body: some View {
        chrome
            .fileImporter(isPresented: $importingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result { delivery.files(urls) }
            }
            .feedbackToastOverlay()
            .task { kernelVerdict = await KernelEntryAvailability.resolve(hasClient: kernel.isAvailable) }
            .task(id: meeshyFilter) { if let meeshyFilter { source = meeshyFilter.source } }
            // Sortir de l'onglet Kernel, de la feuille ou de la page du panneau, c'est sortir du Kernel.
            .adaptiveOnChange(of: source) { previous, _ in if previous == .kernel { kernel.leave() } }
            .onDisappear { kernel.leave() }
    }

    @ViewBuilder private var chrome: some View {
        if inline, let meeshyFilter {
            spaceContent(meeshyFilter).frame(maxHeight: .infinity)
        } else if inline {
            VStack(spacing: 0) {
                HStack(spacing: MeeshySpacing.sm) {
                    sourcePicker
                    Button { importingFiles = true } label: {
                        Image(systemName: "folder")
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel(String(localized: "sources.browseFiles", defaultValue: "Parcourir les fichiers"))
                }
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.xs)
                content.frame(maxHeight: .infinity)
            }
        } else {
            NavigationStack {
                VStack(spacing: 0) {
                    sourcePicker.padding()
                    content.frame(maxHeight: .infinity)
                }
                .navigationTitle(String(localized: "sources.title", defaultValue: "Sources"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { close() } }
                    // Le sélecteur de fichiers du système reste à un geste : la feuille remplace l'ancienne porte « Fichier ».
                    ToolbarItem(placement: .primaryAction) {
                        Button { importingFiles = true } label: { Label(String(localized: "sources.files", defaultValue: "Fichiers"), systemImage: "folder") }
                    }
                }
            }
        }
    }

    private var sourcePicker: some View {
        Picker(String(localized: "sources.title", defaultValue: "Sources"), selection: $source) {
            ForEach(sources) { Text($0.title).tag($0) }
        }
        .pickerStyle(.segmented)
    }

    @ViewBuilder private var content: some View {
        switch source {
        case .scenes: SceneSourceView(onPick: delivery.files, exits: exits)
        case .conversations: ConversationSourceView(onPick: delivery.files, exits: exits)
        case .kernel:
            KernelRootView(model: kernel, mode: .pick(exit: KernelExitNotice(), delivery.kernelItem),
                           onLeave: delivery.leaveKernel)
        }
    }

    /// L'onglet Meeshy en ligne : les scènes par sections, les conversations cherchées par famille, le Kernel tel quel.
    @ViewBuilder private func spaceContent(_ filter: MeeshySpaceFilter) -> some View {
        switch filter.source {
        case .scenes: MeeshySpaceScenesView(kinds: filter.sceneKinds, onPick: delivery.files, exits: exits)
        case .conversations: ConversationSourceView(onPick: delivery.files, exits: exits, family: filter, inlineField: true)
        case .kernel: content
        }
    }

    private var exits: SourcesExits {
        SourcesExits(browseFiles: { importingFiles = true })
    }

    /// En ligne, un choix rejoint la zone et la page reste : le panneau ne se ferme pas.
    private var delivery: SourcesDelivery {
        SourcesDelivery(onPick: onPick, onKernelPick: onKernelPick, close: { if !inline { close() } }, show: { source = $0 })
    }

    /// Une feuille se ferme ; un montage en ligne rend la main au panneau, jamais à l'écran qui le porte.
    private func close() {
        MeeshySheetClose.perform(host: hostClose, system: { dismiss() })
    }
}

/// Ce que la feuille remet à son hôte. Un élément du Kernel part EN MÉMOIRE par
/// `onKernelPick`, jamais comme fichier par `onPick` (#22449) ; « Annuler » du
/// Kernel (N5) revient aux Scènes sans fermer l'hôte.
struct SourcesDelivery {
    let onPick: ([URL]) -> Void
    let onKernelPick: (KernelPickedItem) -> Void
    let close: () -> Void
    let show: (SourcesSheet.Source) -> Void

    func files(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        onPick(urls)
        close()
    }

    func kernelItem(_ item: KernelPickedItem) {
        onKernelPick(item)
        close()
    }

    func leaveKernel() { show(.scenes) }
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
        failing(isOffline: isOffline, keepsServed: true)
    }

    /// `keepsServed` : les médias servis répondaient à la MÊME requête. Ceux d'une autre recherche ne restent jamais
    /// sous une requête qui a échoué — on croirait qu'ils lui répondent.
    func failing(isOffline: Bool, keepsServed: Bool) -> SourcesPhase {
        keepsServed && !items.isEmpty ? self : .failed(isOffline: isOffline)
    }
}

/// Une requête d'origine et ce qu'elle écrit. Une tâche annulée (frappe suivante, onglet changé) n'écrit RIEN :
/// APIClient rend l'annulation en `MeeshyError.network(.noConnection)`, que l'on prendrait pour un réseau absent.
nonisolated enum SourcesFetch {
    static func outcome<Item>(previous: SourcesPhase<Item>, keepsServed: Bool,
                              _ fetch: () async throws -> [Item]) async -> SourcesPhase<Item>? {
        do {
            let items = try await fetch()
            return Task.isCancelled ? nil : .loaded(items)
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return nil }
            return previous.failing(isOffline: ProfileLoadFailure.classify(error) == .offline, keepsServed: keepsServed)
        }
    }
}

nonisolated extension SourcesPhase: Equatable where Item: Equatable {}
nonisolated extension SourcesPhase: Sendable where Item: Sendable {}

/// Les sorties d'un bloc : relancer, ou ouvrir les Fichiers du système.
nonisolated enum SourcesExit: Equatable, Sendable {
    case retry
    case browseFiles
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
            return .block(SourcesBlock(kind: .empty, size: .regular, primary: .browseFiles, secondary: nil))
        case .loaded:
            return .content
        }
    }
}

/// Les gestes que la feuille confie à ses origines.
struct SourcesExits {
    let browseFiles: () -> Void
}

/// Le bloc d'état d'une origine, dessiné par le kit : chaque sortie nommée a son effet.
struct SourcesStateBlock: View {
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
        }
    }
}

/// La grille des Scènes en attente : la silhouette des tuiles qui arrivent.
struct SourcesSkeletonGrid: View {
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
struct SourcesSkeletonRows: View {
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
/// Rien du Kernel ne passe ici : ses éléments voyagent en mémoire (`SourcesDelivery.kernelItem`).
nonisolated enum SourceFiles {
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

    /// Retire un fichier remis par cette feuille (et son dossier), une fois l'hôte en a fait sa copie.
    /// Tout autre fichier est laissé.
    static func discard(_ url: URL) {
        let folder = url.resolvingSymlinksInPath().deletingLastPathComponent()
        guard url.isFileURL,
              folder.deletingLastPathComponent().path == directory.resolvingSymlinksInPath().path
        else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    private static var directory: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sources", isDirectory: true)
    }

    /// Un dossier par fichier : le nom d'origine reste intact, et c'est lui que l'envoi déclare.
    private static func destination(for name: String) -> URL {
        let folder = directory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent(name.replacingOccurrences(of: "/", with: "_"))
    }

    /// `progress` reçoit la part reçue sur l'acteur principal, seulement quand la taille est annoncée.
    static func download(_ urlString: String, name: String,
                         progress: @escaping @MainActor @Sendable (Double) -> Void = { _ in }) async -> URL? {
        guard let remote = MeeshyDownloadOrigin.url(for: urlString) else { return nil }
        var request = URLRequest(url: remote)
        if let token = APIClient.shared.currentTokens().auth { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        // Téléchargé vers un fichier, jamais rapatrié entier en mémoire (#9863).
        let relay = SourceDownloadProgress(report: progress)
        guard let (temporary, response) = try? await URLSession.shared.download(for: request, delegate: relay) else { return nil }
        guard isServed(response) else {
            try? FileManager.default.removeItem(at: temporary)
            return nil
        }
        return move(temporary, name: name)
    }

    /// Seule une réponse HTTP 2xx est le fichier : une page d'erreur (401, 404, 500) n'est jamais jointe.
    nonisolated static func isServed(_ response: URLResponse) -> Bool {
        guard let http = response as? HTTPURLResponse else { return false }
        return (200..<300).contains(http.statusCode)
    }
}

/// Relaie la part reçue d'un téléchargement : la tâche créée est lue au rythme de l'œil jusqu'à sa fin.
private nonisolated final class SourceDownloadProgress: NSObject, URLSessionTaskDelegate, Sendable {
    private let report: @MainActor @Sendable (Double) -> Void

    init(report: @escaping @MainActor @Sendable (Double) -> Void) {
        self.report = report
    }

    func urlSession(_ session: URLSession, didCreateTask task: URLSessionTask) {
        let report = report
        Task {
            while task.state == .running || task.state == .suspended {
                let progress = task.progress
                if !progress.isIndeterminate { await report(progress.fractionCompleted) }
                do { try await Task.sleep(for: .milliseconds(120)) } catch { return }
            }
        }
    }
}

/// Où en est l'ajout d'un média distant (#22116) : rien, en téléchargement (et sa part reçue, absente tant que la taille
/// est inconnue), échoué ou remis. Un seul à la fois ; un échec se dit et ne remet jamais de pièce.
nonisolated enum SourcesJoin: Equatable, Sendable {
    case idle
    case downloading(id: String, fraction: Double?)
    case failed(id: String)
    case done(id: String)

    var isBusy: Bool {
        guard case .downloading = self else { return false }
        return true
    }

    func isDownloading(_ id: String) -> Bool {
        guard case .downloading(let current, _) = self else { return false }
        return current == id
    }

    var fraction: Double? {
        guard case .downloading(_, let fraction) = self else { return nil }
        return fraction
    }

    var announcesFailure: Bool {
        guard case .failed = self else { return false }
        return true
    }

    /// `nil` quand un téléchargement est déjà en vol : un second toucher n'en lance pas un autre.
    func starting(_ id: String) -> SourcesJoin? {
        isBusy ? nil : .downloading(id: id, fraction: nil)
    }

    /// Seule la tuile qui télécharge avance ; un écho tardif ou d'une autre tuile n'écrit rien.
    func progressing(_ id: String, _ fraction: Double) -> SourcesJoin {
        guard isDownloading(id) else { return self }
        return .downloading(id: id, fraction: (min(max(fraction, 0), 1) * 100).rounded() / 100)
    }

    /// La fin du téléchargement de `id` : le fichier reçu part seul ; un échec ne remet rien.
    func finishing(_ id: String, with url: URL?) -> (join: SourcesJoin, pieces: [URL]) {
        guard isDownloading(id) else { return (self, []) }
        guard let url else { return (.failed(id: id), []) }
        return (.done(id: id), [url])
    }
}

/// Joindre un média distant, une seule loi pour les Scènes et les Conversations : la tuile avance, l'échec se dit par
/// un toast — la feuille porte son hôte de toast, elle couvre la racine.
enum SourcesJoining {
    static func join(_ id: String, address: String, name: String,
                     state: Binding<SourcesJoin>, onPick: ([URL]) -> Void) async {
        guard let started = state.wrappedValue.starting(id) else { return }
        state.wrappedValue = started
        let url = await SourceFiles.download(address, name: name) { fraction in
            let next = state.wrappedValue.progressing(id, fraction)
            if next != state.wrappedValue { state.wrappedValue = next }
        }
        let end = state.wrappedValue.finishing(id, with: url)
        state.wrappedValue = end.join
        if end.join.announcesFailure { FeedbackToastManager.shared.showError(failureMessage) }
        if !end.pieces.isEmpty { onPick(end.pieces) }
    }

    static var failureMessage: String {
        String(localized: "sources.join.failed", defaultValue: "Impossible de joindre ce fichier") + ". "
            + String(localized: "sources.join.failed.message", defaultValue: "Vérifie ta connexion et réessaie.")
    }
}

/// La part reçue d'un média en téléchargement, posée sur sa tuile : l'anneau du kit, nommé, inactif au toucher.
struct SourcesJoinProgress: View {
    let fraction: Double?

    var body: some View {
        MeeshyProgressRing(progress: fraction,
                           label: String(localized: "common.downloading", defaultValue: "Téléchargement…"),
                           scrim: true)
    }
}

/// S3 — mes Scènes : Stories · Réels · Publications, chaque média avec sa date d'origine.
struct SceneSourceView: View {
    let onPick: ([URL]) -> Void
    let exits: SourcesExits
    @State private var kind: KernelService.SceneKind = .story
    @State private var phase: SourcesPhase<KernelService.SceneMedia> = .initial
    @State private var join: SourcesJoin = .idle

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
                            Button { Task { await pick(media) } } label: {
                                SceneTile(media: media).overlay { if join.isDownloading(media.id) { SourcesJoinProgress(fraction: join.fraction) } }
                            }
                            .buttonStyle(.plain)
                            .disabled(join.isBusy)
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

    /// La réponse ne s'écrit que pour l'onglet qui l'a demandée : un « Réessayer » en vol ne peint pas l'onglet voisin.
    private func load() async {
        let requested = kind
        if case .failed = phase { phase = .initial }
        guard let next = await SourcesFetch.outcome(previous: phase, keepsServed: true, {
            try await KernelService.shared.sceneMedia(kind: requested, cursor: nil).items
        }), requested == kind else { return }
        phase = next
    }

    private func pick(_ media: KernelService.SceneMedia) async {
        let ext = UTType(mimeType: media.mimeType)?.preferredFilenameExtension ?? "bin"
        let name = media.originalName ?? "\(media.origin.type.lowercased())-\(media.id).\(ext)"
        await SourcesJoining.join(media.id, address: media.fileUrl, name: name, state: $join, onPick: onPick)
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

/// S5 — les médias de toutes mes conversations, par leur nom (`GET /attachments/search`).
/// Le contenu protégé (vue unique, éphémère, flouté, chiffré) n'y figure jamais.
struct ConversationSourceView: View {
    let onPick: ([URL]) -> Void
    let exits: SourcesExits
    /// La famille de médias gardée (puces Médias, Audios, Documents de l'onglet Meeshy).
    var family: MeeshySpaceFilter = .conversations
    /// En ligne, `.searchable` n'a pas de barre de navigation où se poser : la page porte son champ.
    var inlineField = false
    @State private var query = ""
    @State private var phase: SourcesPhase<Item> = .loaded([])
    /// La requête à laquelle répondent les médias servis.
    @State private var servedQuery: String?
    @State private var join: SourcesJoin = .idle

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

        /// Le fichier se lit par son identifiant : l'adresse nue de sa clé refuse un fichier scellé au repos (#13100).
        var fileAddress: String { AttachmentsEndpoint.byAttachmentId(attachmentId: id).path }
    }

    private var shownPhase: SourcesPhase<Item> {
        guard case .loaded(let items) = phase else { return phase }
        return .loaded(items.filter { family.admits(mimeType: $0.mimeType) })
    }

    var body: some View {
        VStack(spacing: 0) {
            if inlineField {
                ContactsSearchField(placeholder: String(localized: "meeshySpace.search", defaultValue: "Chercher dans mes médias", bundle: .main),
                                    query: $query)
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.xs)
            }
            results
        }
        .modifier(SourcesSearchable(query: $query, isOn: !inlineField))
        .task(id: query) { await search(debounced: true) }
    }

    @ViewBuilder private var results: some View {
        let phase = shownPhase
        Group {
            switch SourcesBlockPlan.resolve(phase: phase, query: query) {
            case .skeleton:
                SourcesSkeletonRows()
            case .block(let block):
                SourcesStateBlock(block: block, emptyTitle: block.size == .compact
                                    ? String(localized: "sources.conversations.hint", defaultValue: "Cherche par nom")
                                    : String(localized: "sources.conversations.noResult", defaultValue: "Aucun fichier à ce nom"),
                                  exits: exits, retry: { Task { await search(debounced: false) } })
                    .frame(maxHeight: .infinity, alignment: block.size == .compact ? .top : .center)
                    .padding(.top, block.size == .compact ? MeeshySpacing.lg : 0)
            case .content:
                List(phase.items) { item in
                    Button { Task { await pick(item) } } label: {
                        HStack {
                            Label(item.originalName ?? item.id, systemImage: item.mimeType.hasPrefix("image/") ? "photo" : item.mimeType.hasPrefix("video/") ? "video" : "doc")
                            Spacer(minLength: MeeshySpacing.sm)
                            if join.isDownloading(item.id) { SourcesJoinProgress(fraction: join.fraction) }
                        }
                    }
                    .disabled(join.isBusy)
                }
            }
        }
    }

    private func pick(_ item: Item) async {
        await SourcesJoining.join(item.id, address: item.fileAddress, name: item.originalName ?? item.id,
                                  state: $join, onPick: onPick)
    }

    /// La réponse ne s'écrit que pour la requête encore affichée ; une frappe suivante annule celle-ci sans rien peindre.
    private func search(debounced: Bool) async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { phase = .loaded([]); servedQuery = nil; return }
        if phase.items.isEmpty { phase = .initial }
        if debounced { do { try await Task.sleep(for: .milliseconds(300)) } catch { return } }
        guard let next = await SourcesFetch.outcome(previous: phase, keepsServed: servedQuery == q, {
            let response: APIResponse<Page> = try await APIClient.shared.request(
                AttachmentsEndpoint.search, queryItems: [URLQueryItem(name: "q", value: q), URLQueryItem(name: "limit", value: "50")])
            return response.data.attachments
        }), q == query.trimmingCharacters(in: .whitespaces) else { return }
        phase = next
        if case .loaded = next { servedQuery = q }
    }
}

/// `.searchable` seulement là où une barre de navigation l'accueille.
private struct SourcesSearchable: ViewModifier {
    @Binding var query: String
    let isOn: Bool

    func body(content: Content) -> some View {
        if isOn { content.searchable(text: $query) } else { content }
    }
}
