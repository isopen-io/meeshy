import MeeshySDK
import MeeshyUI
import SwiftUI

/// L'espace Meeshy de l'onglet Meeshy du panneau d'ajout : deux origines,
/// Scènes (mes stories, réels, publications) et Conversations. Le Kernel est
/// l'onglet « My Kernel » (`MyKernelPage`, #23087) : l'espace n'en garde plus ni
/// origine ni coffre (#23117). La pellicule a sa porte dans le (+) : l'espace
/// ne la redouble pas (#22001).
/// Il n'est monté qu'EN LIGNE, sans barre de navigation : l'ancienne feuille
/// modale « Sources » est retirée (#22456, écran F). « Parcourir les fichiers »
/// ouvre LE sélecteur de l'hôte, par la porte que le panneau remet (#23118) :
/// l'espace n'en tient aucun à lui. Chaque choix arrive à l'hôte sous forme de
/// fichiers temporaires prêts à joindre ; l'hôte les fait passer par son pipeline habituel.
struct SourcesSheet: View {
    nonisolated enum Source: String, CaseIterable, Identifiable, Sendable {
        case scenes, conversations
        var id: String { rawValue }
        var title: String {
            switch self {
            case .scenes: return String(localized: "sources.scenes", defaultValue: "Scènes")
            case .conversations: return String(localized: "sources.conversations", defaultValue: "Conversations")
            }
        }
    }

    let onPick: ([URL]) -> Void
    @State private var source: Source = .scenes
    /// « Ajouter au Kernel » des scènes suit la loi de l'entrée des réglages : serveur ET client.
    @State private var kernelVerdict = GatewayCapabilityMemory.shared.verdict(.kernel)
    /// La puce de l'onglet Meeshy (#22448) : posée, le panneau porte les filtres et la page ses sections.
    @Environment(\.composerMeeshyFilter) private var meeshyFilter
    /// La porte de l'hôte (#23118) : « Parcourir les fichiers » ouvre son sélecteur, jamais un second.
    @Environment(\.composerPanelDoor) private var panelDoor
    /// Les liens de la conversation (#23205), servis par l'hôte qui en tient une ; absents, la puce n'a pas de page.
    @Environment(\.composerConversationLinks) private var conversationLinks

    private var hasKernelClient: Bool { KernelOpaqueProvider.isEmbedded }

    var body: some View {
        chrome
            .task { kernelVerdict = await KernelEntryAvailability.resolve(hasClient: hasKernelClient) }
            .task(id: meeshyFilter) { if let meeshyFilter { source = meeshyFilter.source } }
    }

    /// La puce posée, le panneau porte les filtres et la page ses sections ; sans puce, l'origine se choisit ici.
    @ViewBuilder private var chrome: some View {
        if let meeshyFilter {
            spaceContent(meeshyFilter).frame(maxHeight: .infinity)
        } else {
            VStack(spacing: 0) {
                sourcePicker
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.xs)
                content.frame(maxHeight: .infinity)
            }
        }
    }

    private var sourcePicker: some View {
        MeeshySegmented(String(localized: "sources.title", defaultValue: "Sources"), selection: $source,
                        options: Source.allCases.map { MeeshySegmentedOption(id: $0, title: $0.title) }, tone: .theme)
    }

    @ViewBuilder private var content: some View {
        switch source {
        case .scenes: SceneSourceView(onPick: delivery.files, exits: exits,
                                      kernelVerdict: kernelVerdict, hasKernelClient: hasKernelClient)
        case .conversations: ConversationSourceView(onPick: delivery.files, exits: exits,
                                                    kernelVerdict: kernelVerdict, hasKernelClient: hasKernelClient)
        }
    }

    /// L'onglet Meeshy en ligne : les scènes par sections, les conversations cherchées par famille.
    @ViewBuilder private func spaceContent(_ filter: MeeshySpaceFilter) -> some View {
        if filter == .links {
            if let conversationLinks { ComposerLinksPage(links: conversationLinks) }
        } else {
            sourceContent(filter)
        }
    }

    @ViewBuilder private func sourceContent(_ filter: MeeshySpaceFilter) -> some View {
        switch filter.source {
        case .scenes: SceneSourceView(onPick: delivery.files, exits: exits, kinds: filter.sceneKinds, layout: .sections,
                                      kernelVerdict: kernelVerdict, hasKernelClient: hasKernelClient)
        case .conversations: ConversationSourceView(onPick: delivery.files, exits: exits, family: filter, inlineField: true,
                                                    kernelVerdict: kernelVerdict, hasKernelClient: hasKernelClient)
        }
    }

    private var exits: SourcesExits {
        SourcesExits.through(panelDoor)
    }

    /// Un choix rejoint la zone et la page reste : le panneau ne se ferme pas.
    private var delivery: SourcesDelivery {
        SourcesDelivery(onPick: onPick)
    }
}

/// Ce que l'espace remet à son hôte : des fichiers prêts à joindre, jamais une liste vide. Rien du Kernel ne
/// passe ici : ses éléments partent EN MÉMOIRE depuis l'onglet My Kernel (#22449).
struct SourcesDelivery {
    let onPick: ([URL]) -> Void

    func files(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        onPick(urls)
    }
}

// MARK: - Ce que la feuille montre, selon ce qu'elle sait (#22098)
//
// Une seule loi décide : le squelette pendant le chargement, l'erreur toujours avec « Réessayer » sauf si ce serveur
// n'a pas la route (#22601), le vide toujours avec une sortie vers les Fichiers. Un bloc sans sortie ne se dessine pas, et en DEBUG il faisait tomber l'app.

/// Où en est une origine : en chargement, servie, en échec (réseau absent ou panne en face), ou absente de ce serveur.
nonisolated enum SourcesPhase<Item> {
    case loading
    case loaded([Item])
    case failed(isOffline: Bool)
    case absent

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
        case .absent:
            return .block(SourcesBlock(kind: .error, size: .regular, primary: .browseFiles, secondary: nil))
        case .loaded(let items) where items.isEmpty:
            return .block(SourcesBlock(kind: .empty, size: .regular, primary: .browseFiles, secondary: nil))
        case .loaded:
            return .content
        }
    }
}

/// Les gestes que la feuille confie à ses origines.
struct SourcesExits {
    /// `nil` chez un hôte qui ne sert pas les Fichiers : la sortie est absente, jamais un bouton mort.
    let browseFiles: (() -> Void)?

    /// Les sorties d'un hôte : « Parcourir les fichiers » ouvre la porte Fichiers de son onglet Meeshy (#23118).
    static func through(_ door: ((ComposerDrawerTab) -> Void)?) -> SourcesExits {
        SourcesExits(browseFiles: door.map { open in { open(.meeshy) } })
    }
}

/// Le bloc d'état d'une origine, dessiné par le kit : chaque sortie nommée a son effet.
struct SourcesStateBlock: View {
    let block: SourcesBlock
    let emptyTitle: String
    let exits: SourcesExits
    let retry: () -> Void

    /// Une sortie vers les Fichiers n'existe que si l'hôte les sert ; « Réessayer » ne dépend de personne.
    static func offersExit(_ block: SourcesBlock, exits: SourcesExits) -> Bool {
        block.primary != .browseFiles || exits.browseFiles != nil
    }

    @ViewBuilder var body: some View {
        if Self.offersExit(block, exits: exits) {
            MeeshyStateBlock(kind: block.kind, title: title,
                             primary: action(block.primary),
                             secondary: block.secondary.map(action),
                             art: .none,
                             size: block.size)
                .padding(.horizontal, block.size == .compact ? MeeshySpacing.lg : 0)
        } else {
            MeeshyStateBlock(kind: .empty, title: title, primary: nil, art: .none, size: .compact)
                .padding(.horizontal, MeeshySpacing.lg)
        }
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
                                          systemImage: "folder", perform: exits.browseFiles ?? {})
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
    /// `key` : la clé du média Meeshy dont vient le fichier (`SourcePieceKey`) ; elle voyage dans le nom de son
    /// dossier, que l'import relit (`sourceKey(of:)`), et la zone la numérote.
    static func move(_ temporary: URL, name: String, key: String? = nil) -> URL? {
        place(temporary, at: destination(for: name, key: key))
    }

    private static func place(_ temporary: URL, at url: URL) -> URL? {
        do {
            try FileManager.default.moveItem(at: temporary, to: url)
            try protect(url)
            return url
        } catch {
            discard(url)
            return nil
        }
    }

    /// Par `FileManager` : sous iOS 27, `NSURL.setResourceValue` refuse la protection complète d'un fichier déjà posé
    /// (Cocoa 513), et le fichier choisi n'arrivait jamais à l'hôte.
    private static func protect(_ url: URL) throws {
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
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

    /// La clé du média Meeshy dont vient un fichier remis par cette feuille ; `nil` pour tout autre fichier.
    static func sourceKey(of url: URL) -> String? {
        let folder = url.deletingLastPathComponent()
        guard folder.deletingLastPathComponent().lastPathComponent == directory.lastPathComponent,
              let marker = folder.lastPathComponent.range(of: keySeparator, options: .backwards)
        else { return nil }
        let key = String(folder.lastPathComponent[..<marker.lowerBound])
        return key.isEmpty ? nil : key
    }

    private static let keySeparator = "~"

    private static var directory: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sources", isDirectory: true)
    }

    /// Un dossier par fichier : le nom d'origine reste intact, et c'est lui que l'envoi déclare.
    private static func destination(for name: String, key: String?) -> URL {
        let unique = UUID().uuidString
        let safeKey = key?.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: keySeparator, with: "_")
        let folder = directory.appendingPathComponent(safeKey.map { $0 + keySeparator + unique } ?? unique, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent(ComposerFileCopier.safeName(name.replacingOccurrences(of: "/", with: "_")))
    }

    /// `progress` reçoit la part reçue sur l'acteur principal, seulement quand la taille est annoncée. Un fichier
    /// déjà sur l'appareil (étagère `MeeshyFileShelf`, #23119) se remet sans téléchargement ; un fichier téléchargé
    /// y laisse sa copie.
    static func download(_ urlString: String, name: String, mimeType: String = "", key: String? = nil,
                         progress: @escaping @MainActor @Sendable (Double) -> Void = { _ in }) async -> URL? {
        let shelf = await MeeshyFileShelf.current()
        let owner = await MainActor.run { AuthManager.shared.currentUser?.id }
        let addresses = [urlString, MeeshyConfig.resolveMediaURL(urlString)?.absoluteString].compactMap { $0 }
        let target = destination(for: name, key: key)
        if let kept = await shelf.handOver(addresses, mimeType: mimeType, owner: owner, to: target) {
            try? protect(kept)
            return kept
        }
        guard let remote = MeeshyDownloadOrigin.url(for: urlString) else { discard(target); return nil }
        var request = URLRequest(url: remote)
        if let token = APIClient.shared.currentTokens().auth { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        // Téléchargé vers un fichier, jamais rapatrié entier en mémoire (#9863).
        let relay = SourceDownloadProgress(report: progress)
        guard let (temporary, response) = try? await URLSession.shared.download(for: request, delegate: relay) else {
            discard(target)
            return nil
        }
        guard isServed(response) else {
            try? FileManager.default.removeItem(at: temporary)
            discard(target)
            return nil
        }
        await shelf.keep(temporary, address: urlString, mimeType: mimeType, owner: owner)
        return place(temporary, at: target)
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

    /// Ce que le contrôle média du kit montre SUR la tuile `id` (règle 9) : l'anneau pendant la jonction, ↻ après un
    /// échec, rien sinon — jamais une face « lecture » : la tuile se coche, elle ne se joue pas.
    func transferState(of id: String) -> MeeshyMediaTransferState? {
        switch self {
        case .downloading(let current, let fraction) where current == id: return .downloading(progress: fraction)
        case .failed(let current) where current == id: return .failed
        default: return nil
        }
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

/// Joindre un média distant, une seule loi pour les Scènes et les Conversations : la tuile avance, l'échec s'écrit SUR
/// la tuile (↻) et se dit à VoiceOver.
enum SourcesJoining {
    static func join(_ id: String, address: String, name: String, mimeType: String = "", key: String? = nil,
                     state: Binding<SourcesJoin>, onPick: ([URL]) -> Void) async {
        guard let started = state.wrappedValue.starting(id) else { return }
        state.wrappedValue = started
        let url = await SourceFiles.download(address, name: name, mimeType: mimeType, key: key) { fraction in
            let next = state.wrappedValue.progressing(id, fraction)
            if next != state.wrappedValue { state.wrappedValue = next }
        }
        let end = state.wrappedValue.finishing(id, with: url)
        state.wrappedValue = end.join
        if end.join.announcesFailure { UIAccessibility.post(notification: .announcement, argument: failureMessage) }
        if !end.pieces.isEmpty { onPick(end.pieces) }
    }

    static var failureMessage: String {
        String(localized: "sources.join.failed", defaultValue: "Impossible de joindre ce fichier") + ". "
            + String(localized: "sources.join.failed.message", defaultValue: "Vérifie ta connexion et réessaie.")
    }
}

/// La jonction d'un média, posée sur sa tuile : UN contrôle du kit, l'anneau qui avance puis ↻ qui la rejoue.
struct SourcesJoinControl: View {
    let state: MeeshyMediaTransferState
    let onRetry: () -> Void

    var body: some View {
        MeeshyMediaTransferControl(state: state, isPlayable: false, onRetry: onRetry)
            .accessibilityIdentifier("sources.join.control")
    }
}

/// **L'onglet My Kernel** (#23087, #23117) : le Kernel seul, déverrouillage et coffre, monté EN LIGNE dans le
/// panneau. Aucune porte vers la Galerie ni l'app Fichiers : on y ajoute par l'appui long « Ajouter au Kernel »
/// des autres navigations. Un élément envoyé part EN MÉMOIRE (`onKernelPick`, #22449), sans confirmation, annoncé
/// à la zone d'envoi dès le geste (#23822, #23823). Quitter la page ou
/// l'onglet, c'est quitter le Kernel (#22450) ; « Sortir » (et « Annuler » du pavé) verrouille PUIS rend
/// l'onglet d'où l'on venait, sans fermer le panneau. « Voir dans la conversation », lui, le ferme : il couvrirait le fil.
///
/// Le panneau monte cette page d'avance, à côté de l'onglet choisi. Tant qu'un Kernel est tenu ouvert depuis les
/// Chats, elle attend d'être choisie : montée hors de l'écran, elle le reprendrait et en effacerait l'échéance (#26056).
struct MyKernelPage: View {
    let onKernelPick: @MainActor (KernelPickEvent) -> Void
    @Environment(\.composerPanelPageIsCurrent) private var isCurrentPage
    @State private var wasMounted = false

    /// Choisir : chaque pièce envoyée est annoncée, déchiffrée en mémoire, puis remise à l'hôte.
    static func mode(onKernelPick: @escaping @MainActor (KernelPickEvent) -> Void) -> KernelRootView.Mode {
        .pick(onKernelPick)
    }

    static func mounts(isCurrent: Bool, wasMounted: Bool, isHolding: Bool) -> Bool {
        isCurrent || wasMounted || !isHolding
    }

    var body: some View {
        if Self.mounts(isCurrent: isCurrentPage, wasMounted: wasMounted, isHolding: KernelLingering.shared.isHolding) {
            MyKernelPanel(onKernelPick: onKernelPick).onAppear { wasMounted = true }
        } else {
            Color.clear.accessibilityHidden(true)
        }
    }
}

private struct MyKernelPanel: View {
    let onKernelPick: @MainActor (KernelPickEvent) -> Void
    @StateObject private var kernel = KernelVaultModel.forNewScreen()
    @Environment(\.composerPanelReturn) private var panelReturn
    @Environment(\.composerPanelClose) private var panelClose
    @Environment(\.composerPanelPageIsCurrent) private var isCurrentPage

    var body: some View {
        KernelRootView(model: kernel, mode: MyKernelPage.mode(onKernelPick: onKernelPick), onLeave: leave, onGoToChats: panelClose)
            .modifier(KernelLeavesWithThePage { if !KernelLingering.shared.holds(kernel) { Task { await kernel.lock() } } })
            .frame(maxHeight: .infinity)
            .adaptiveOnChange(of: isCurrentPage) { _, isCurrent in if isCurrent { KernelLingering.shared.pageReturned(kernel) } }
            .onDisappear { KernelLingering.shared.hostClosed(kernel) }
    }

    private func leave() {
        KernelLingering.shared.hostClosed(kernel)
        panelReturn?()
    }
}
