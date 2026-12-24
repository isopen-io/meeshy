import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que l'hôte sert des fichiers de l'onglet Meeshy** (#22447, #23087, écran P3) : les fichiers déjà passés
/// par Meeshy, et l'ingestion qui reçoit le fichier choisi (la même voie qu'un dépôt ou un collage). La puce
/// montrée est celle de l'onglet (`ComposerMeeshyWiring`).
struct ComposerFilesWiring {
    let model: ComposerRecentFilesModel
    let attach: ([ComposerIngest]) -> Void
    var me: String?
}

extension ComposerFilesWiring {
    /// **Ce que la barre sert** : les fichiers en ligne quand l'hôte les reçoit (`onIngest`, la voie d'un dépôt,
    /// qui garde la règle de l'invité) et que la graine offre les fichiers.
    @MainActor
    static func bar(offer: ComposerAttachmentOffer, model: ComposerRecentFilesModel,
                    onIngest: (([ComposerIngest]) -> Void)?,
                    onInteraction: (() -> Void)?, me: String? = AuthManager.shared.currentUser?.id) -> ComposerFilesWiring? {
        guard offer.file, let onIngest else { return nil }
        return ComposerFilesWiring(model: model,
                                   attach: { onInteraction?(); onIngest($0) },
                                   me: me)
    }
}

/// Les fichiers déjà passés par Meeshy (cache d'abord, jamais le réseau), relus en silence à l'ouverture de
/// l'onglet si la dernière lecture a plus de quelques minutes (`SourcesFreshness`, #23181) : la liste servie reste
/// à l'écran pendant la relecture. Le fichier en cours de préparation ne se joint
/// pas deux fois, et une pièce que le serveur ne sert plus quitte la liste. Rien d'une conversation verrouillée n'y
/// entre (#26286), et la verrouiller retire aussitôt ce qui était montré.
@MainActor
final class ComposerRecentFilesModel: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE → double-free au démontage hors d'une tâche.
    nonisolated deinit {}

    @Published private(set) var files: [ShareableFileAttachment] = []
    @Published private(set) var isLoaded = false
    @Published private(set) var preparing: String?

    private let read: @concurrent @Sendable () async -> [ShareableFileAttachment]
    private let now: () -> Date
    private let locks: () -> ConversationContentLocks
    private var gone: Set<String> = []
    private var loadedAt: Date?
    /// Une page a demandé la liste : un verrou qui change la relit.
    private var isAsked = false
    /// Une lecture commencée sous d'autres verrous ne s'écrit pas.
    private var lockChanges = 0
    private var lockWatch: AnyCancellable?

    init(read: @escaping @concurrent @Sendable () async -> [ShareableFileAttachment] = ComposerRecentFilesModel.liveRead,
         now: @escaping () -> Date = { Date() },
         locks: @escaping () -> ConversationContentLocks = { ConversationLockManager.shared.contentLocks },
         notificationCenter: NotificationCenter = .default) {
        self.read = read
        self.now = now
        self.locks = locks
        lockWatch = notificationCenter.publisher(for: .conversationContentLocksDidChange)
            .sink { [weak self] _ in self?.locksChanged() }
    }

    func load() async {
        isAsked = true
        guard locks().isKnown else { return }
        let change = lockChanges
        let fresh = await read()
        guard change == lockChanges else { return }
        let current = locks()
        files = fresh.filter {
            !gone.contains($0.attachmentId) && !current.hides($0.conversationId) && MeeshyDownloadOrigin.url(for: $0.fileUrl) != nil
        }
        isLoaded = true
        loadedAt = now()
    }

    /// Ce qu'on vient de verrouiller part tout de suite ; la base se relit ensuite. Une liste vidée par un verrou n'a pas
    /// encore répondu : « Aucun fichier » attend la relecture.
    private func locksChanged() {
        lockChanges += 1
        loadedAt = nil
        let current = locks()
        files.removeAll { current.hides($0.conversationId) }
        if files.isEmpty { isLoaded = false }
        guard isAsked else { return }
        Task { await load() }
    }

    /// Le verrou se relit au toucher : ce qu'on emporte sort de l'écran.
    func mayTake(_ file: ShareableFileAttachment) -> Bool { !locks().hides(file.conversationId) }

    /// L'onglet réapparaît : la base ne se relit que si la dernière lecture n'est plus fraîche.
    func refresh() async {
        guard !SourcesFreshness.isFresh(refreshedAt: loadedAt, now: now()) else { return }
        await load()
    }

    /// Prépare une copie locale du fichier et la remet à `attach` ; `false` si elle n'a pas pu être faite.
    @discardableResult
    func pick(_ file: ShareableFileAttachment, attach: ([ComposerIngest]) -> Void,
              copy: (ShareableFileAttachment) async throws -> URL = { try await ComposerFileCopier.copy($0) }) async -> Bool {
        guard preparing == nil, mayTake(file) else { return false }
        preparing = file.attachmentId
        defer { preparing = nil }
        do {
            attach([.file(url: try await copy(file), name: file.name, mime: file.mimeType)])
            return true
        } catch ComposerFilePickFailure.gone {
            gone.insert(file.attachmentId)
            files.removeAll { $0.attachmentId == file.attachmentId }
            return false
        } catch {
            return false
        }
    }

    nonisolated static let liveRead: @concurrent @Sendable () async -> [ShareableFileAttachment] = {
        let locks = await MainActor.run { ConversationLockManager.shared.contentLocks }
        return await read(DependencyContainer.shared.messagePersistence, locks: locks)
    }

    /// La base locale, lue hors du fil principal.
    @concurrent
    private nonisolated static func read(_ persistence: MessagePersistenceActor,
                                         locks: ConversationContentLocks) async -> [ShareableFileAttachment] {
        (try? ShareableFileAttachments.rejoinable(in: persistence, locks: locks)) ?? []
    }
}

extension ShareableFileAttachments {
    /// Les fichiers que la loi de sortie laisse re-joindre ailleurs (`Message.mayRejoinPieces`), hors des conversations
    /// verrouillées. Le verrou se juge message par message, AVANT la limite : une conversation verrouillée ne vide
    /// jamais la liste.
    nonisolated static func rejoinable(in persistence: MessagePersistenceActor, limit: Int = 60, pageSize: Int = 120,
                                       locks: ConversationContentLocks) throws -> [ShareableFileAttachment] {
        guard locks.isKnown else { return [] }
        return try read(in: persistence, limit: limit, pageSize: pageSize) {
            !locks.hides($0.conversationId) && $0.mayRejoinPieces
        }
    }
}

/// Pourquoi un fichier n'a pas pu être préparé : la pièce n'est plus servie (supprimée, hors de portée, chiffrée),
/// ou elle ne se joint pas pour l'instant (réseau absent et adresse gardée échue).
nonisolated enum ComposerFilePickFailure: Error, Equatable {
    case gone
    case unreachable
}

/// Ce que la passerelle répond quand on lui redemande une pièce : une adresse fraîche, une pièce qu'elle ne sert
/// plus à ce lecteur, ou rien pour l'instant (panne passagère).
nonisolated enum ComposerFileAddressAnswer: Equatable, Sendable {
    case fresh(String)
    case gone
    case unavailable
}

/// **L'adresse d'où télécharger un fichier déjà passé par Meeshy.** Celle que garde la base locale est signée pour
/// ce lecteur et ÉCHOIT (six heures et un pas, `readerFileSignature.ts`) : elle se redemande à la passerelle avant
/// chaque copie, et ne sert telle quelle que si la passerelle ne répond pas ET qu'elle vaut encore.
nonisolated enum ComposerFileAddress {
    static func resolve(_ file: ShareableFileAttachment, now: Date = Date(),
                        ask: (String) async -> ComposerFileAddressAnswer) async throws -> String {
        switch await ask(file.attachmentId) {
        case .fresh(let url): return url
        case .gone: throw ComposerFilePickFailure.gone
        case .unavailable:
            guard !isExpired(file.fileUrl, now: now) else { throw ComposerFilePickFailure.unreachable }
            return file.fileUrl
        }
    }

    /// Une adresse signée (`/attachments/signed/<pièce>.<lecteur>.<échéance>.<mac>/…`) dont l'échéance est passée.
    /// Une adresse non signée n'échoit pas.
    static func isExpired(_ fileUrl: String, now: Date) -> Bool {
        guard let range = fileUrl.range(of: Self.signedURLMarker) else { return false }
        let token = fileUrl[range.upperBound...].prefix { $0 != "/" }
        let parts = token.split(separator: ".")
        guard parts.count == 4, let deadline = TimeInterval(parts[2]) else { return true }
        return Date(timeIntervalSince1970: deadline) <= now
    }

    /// Le préfixe d'une adresse signée, DÉRIVÉ à l'exécution du même endpoint généré qui la
    /// fabrique (`AttachmentsEndpoint.signedByTokenByWildcard`) — jamais une chaîne dupliquée
    /// à la main : un marqueur recopié survit sans faute à un renommage de la route, et
    /// l'audit `endpoint-literal-audit` (#4588) prenait à tort ce marqueur, structurellement
    /// trop court pour matcher la route à joker final, pour un appel qui rendrait 404.
    private static let signedURLMarker: String = {
        let token = "T", wildcard = "W", apiPrefix = "/api/v1"
        let probe = AttachmentsEndpoint.signedByTokenByWildcard(token: token, wildcard: wildcard).path
        let withoutPrefix = probe.hasPrefix(apiPrefix) ? String(probe.dropFirst(apiPrefix.count)) : probe
        return String(withoutPrefix.dropLast(token.count + 1 + wildcard.count))
    }()

    /// Une pièce disparue ou refusée à ce lecteur — jamais une panne passagère.
    static let goneStatuses: Set<Int> = [403, 404, 410]

    private nonisolated struct Metadata: Decodable {
        nonisolated struct Attachment: Decodable {
            let fileUrl: String?
            let isEncrypted: Bool?
        }
        let attachment: Attachment
    }

    /// La passerelle relit la pièce pour ce lecteur (appartenance et vie du message rejouées) et la resigne.
    @concurrent
    static func ask(_ attachmentId: String) async -> ComposerFileAddressAnswer {
        do {
            let response: APIResponse<Metadata> = try await APIClient.shared.request(
                AttachmentsEndpoint.byAttachmentIdMetadata(attachmentId: attachmentId),
                method: "GET", body: nil, queryItems: nil
            )
            let piece = response.data.attachment
            guard piece.isEncrypted != true, let url = piece.fileUrl, !url.isEmpty else { return .gone }
            return .fresh(url)
        } catch {
            guard let status = PackHTTPStatus.code(of: error), goneStatuses.contains(status) else { return .unavailable }
            return .gone
        }
    }
}

/// La copie locale d'un fichier déjà passé par Meeshy : celle que l'appareil a déjà (étagère `MeeshyFileShelf` :
/// documents gardés, sons, vidéos et images des caches médias, #23119), sinon téléchargée depuis une adresse fraîche,
/// et gardée pour la fois suivante. Le fichier rendu est dans notre conteneur, sous son nom d'origine ; l'ingestion
/// en devient propriétaire.
nonisolated enum ComposerFileCopier {
    static func copy(_ file: ShareableFileAttachment,
                     shelf: MeeshyFileShelf? = nil,
                     owner: String? = nil,
                     ask: (String) async -> ComposerFileAddressAnswer = { await ComposerFileAddress.ask($0) }) async throws -> URL {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("composer-files", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let destination = folder.appendingPathComponent(safeName(file.name))
        let resolvedShelf: MeeshyFileShelf
        if let shelf { resolvedShelf = shelf } else { resolvedShelf = await MeeshyFileShelf.current() }
        let reader: String?
        if let owner { reader = owner } else { reader = await MainActor.run { AuthManager.shared.currentUser?.id } }
        let addresses = shelfAddresses(of: file)
        if let kept = await resolvedShelf.handOver(addresses, mimeType: file.mimeType, owner: reader, to: destination) {
            return kept
        }
        let address = try await ComposerFileAddress.resolve(file, ask: ask)
        guard let remote = MeeshyDownloadOrigin.url(for: address) else { throw URLError(.badURL) }
        let (downloaded, response) = try await URLSession.shared.download(from: remote)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw ComposerFileAddress.goneStatuses.contains(http.statusCode) ? ComposerFilePickFailure.gone : ComposerFilePickFailure.unreachable
        }
        await resolvedShelf.keep(downloaded, address: addresses[0], mimeType: file.mimeType, owner: reader)
        try FileManager.default.moveItem(at: downloaded, to: destination)
        return destination
    }

    /// Les adresses sous lesquelles l'appareil a pu garder ce fichier : son identifiant (stable, même quand
    /// l'adresse servie change), puis l'adresse servie, telle quelle et résolue.
    static func shelfAddresses(of file: ShareableFileAttachment) -> [String] {
        [AttachmentsEndpoint.byAttachmentId(attachmentId: file.attachmentId).path, file.fileUrl,
         MeeshyConfig.resolveMediaURL(file.fileUrl)?.absoluteString].compactMap { $0 }
    }

    static func safeName(_ name: String) -> String {
        let leaf = (name as NSString).lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
        return leaf.isEmpty || leaf == "." || leaf == ".." ? "fichier" : leaf
    }
}

/// **L'onglet Fichiers, en ligne** (#22447, écran P3) : les documents et les sons déjà passés par Meeshy en tête,
/// filtrés par la puce du panneau, avec la poignée par mois ; un toucher joint le fichier et le panneau reste
/// ouvert pour le suivant. Rien encore : « Parcourir… » ouvre l'app Fichiers.
struct ComposerFilesPage: View {
    let wiring: ComposerFilesWiring
    let filter: ComposerFilesFilter
    var tint: Color = MeeshyColors.brandPrimary
    let onBrowse: () -> Void

    @ObservedObject private var model: ComposerRecentFilesModel
    /// « Ajouter au Kernel » à l'appui long (#23117) : la copie locale se range selon son type, puis s'efface.
    @StateObject private var kernelKeep = MediaSaveCoordinator(exitGate: .open)
    @Environment(\.composerPanelQuery) private var query

    init(wiring: ComposerFilesWiring, filter: ComposerFilesFilter, tint: Color = MeeshyColors.brandPrimary,
         onBrowse: @escaping () -> Void) {
        self.wiring = wiring
        self.filter = filter
        self.tint = tint
        self.onBrowse = onBrowse
        _model = ObservedObject(wrappedValue: wiring.model)
    }

    var body: some View {
        content
            .task { await model.refresh() }
            .mediaSaveFlow(kernelKeep)
            .onAppear { reportSearchable() }
            .adaptiveOnChange(of: model.files.isEmpty) { _, _ in reportSearchable() }
    }

    private func reportSearchable() {
        query?.onSearchable(!(model.isLoaded && model.files.isEmpty))
    }

    @ViewBuilder
    private var content: some View {
        let shown = ComposerFilesShelf.shown(model.files, filter: filter)
        let found = query.map { ComposerFilesShelf.matching(shown, words: $0.words) } ?? shown
        if let query, query.isSearching, found.isEmpty {
            ComposerPanelNothingFound(
                outcome: .of(isSearching: true, inFilter: 0, isReading: !model.isLoaded,
                             inTab: ComposerFilesShelf.matching(model.files, words: query.words).count),
                filterName: ComposerMeeshyChip.file(filter).label, tint: tint, query: query)
        } else if model.isLoaded, shown.isEmpty {
            ScrollView(.vertical, showsIndicators: false) {
                MeeshyStateBlock(
                    kind: .empty,
                    title: filter == .recents
                        ? String(localized: "composer.files.empty", defaultValue: "Aucun fichier passé par Meeshy", bundle: .main)
                        : String(localized: "composer.files.emptyType", defaultValue: "Aucun fichier de ce type", bundle: .main),
                    primary: MeeshyStateBlockAction(title: ComposerFilesFilter.browseLabel, systemImage: "folder") { onBrowse() },
                    art: .none, tint: tint, announces: false, systemImage: "doc")
                    .padding(.vertical, MeeshySpacing.lg)
            }
        } else {
            list(found)
        }
    }

    private func list(_ shown: [ShareableFileAttachment]) -> some View {
        let marks = ComposerFilesShelf.marks(for: shown)
        let offered = KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered)
        return ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(spacing: MeeshySpacing.sm) {
                    ForEach(shown) { file in
                        ComposerFileRow(file: file, badge: ComposerFilesShelf.badge(for: file),
                                        meta: ComposerFileMeta.text(for: file, me: wiring.me),
                                        tone: ComposerFileRow.tone(for: file),
                                        isPreparing: model.preparing == file.attachmentId) { pick(file) }
                            .contextMenu { KernelKeepMenuButton(action: offered ? { keep(file) } : nil) }
                            .id(file.attachmentId)
                    }
                }
                .padding(.leading, MeeshySpacing.md)
                .padding(.trailing, MeeshySpacing.xl)
                .padding(.vertical, MeeshySpacing.sm)
            }
            .overlay(alignment: .trailing) {
                MeeshyAddPanelScroller(marks: MeeshyAddPanelMarks(
                    marks: marks.map { MeeshyAddPanelMark(id: $0.id, label: $0.label, section: $0.year) },
                    current: nil,
                    label: String(localized: "composer.files.marks", defaultValue: "Défiler par date", bundle: .main)
                ) { mark in
                    guard let target = marks.first(where: { $0.id == mark.id }) else { return }
                    proxy.scrollTo(target.fileId, anchor: .top)
                }, tint: tint)
                .padding(.vertical, MeeshySpacing.sm)
            }
        }
    }

    /// La copie que poserait « joindre » (cache audio d'abord, sinon une adresse fraîche), gardée puis effacée avec
    /// son dossier.
    private func keep(_ file: ShareableFileAttachment) {
        guard model.mayTake(file) else { return }
        Task {
            await kernelKeep.keepInKernel(fetching: {
                guard let url = try? await ComposerFileCopier.copy(file) else { return nil }
                return KernelLocalFile(url: url, name: file.name, mimeType: file.mimeType)
            }, piece: file.id, discard: { try? FileManager.default.removeItem(at: $0.deletingLastPathComponent()) })
        }
    }

    private func pick(_ file: ShareableFileAttachment) {
        Task {
            let attached = await model.pick(file, attach: wiring.attach)
            if !attached { ComposerIngestFeedback.showFailure(names: [file.name]) }
        }
    }
}

/// Ce que dit la ligne sous le nom : le sens, puis quand (« Envoyé · hier », « Reçu de Léa · 3 déc. »).
nonisolated enum ComposerFileMeta {
    static func text(for file: ShareableFileAttachment, me: String?, now: Date = Date(),
                     calendar: Calendar = .current) -> String {
        "\(direction(ComposerFilesShelf.direction(of: file, me: me))) · \(when(file.passedAt, now: now, calendar: calendar))"
    }

    static func direction(_ direction: ComposerFileDirection) -> String {
        switch direction {
        case .sent:
            return String(localized: "composer.files.sent", defaultValue: "Envoyé", bundle: .main)
        case .received(let name?):
            return String(format: String(localized: "composer.files.receivedFrom", defaultValue: "Reçu de %@", bundle: .main), name)
        case .received(nil):
            return String(localized: "composer.files.received", defaultValue: "Reçu", bundle: .main)
        }
    }

    static func when(_ date: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return date.formatted(date: .omitted, time: .shortened) }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return String(localized: "composer.files.yesterday", defaultValue: "hier", bundle: .main)
        }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }
}

/// Une ligne de l'onglet Fichiers : la pastille du type, le nom, le sens et la date (écran P3).
private struct ComposerFileRow: View {
    let file: ShareableFileAttachment
    let badge: String
    let meta: String
    let tone: Color
    let isPreparing: Bool
    let onTap: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    static func tone(for file: ShareableFileAttachment) -> Color {
        if ComposerFilesShelf.isPDF(file) { return MeeshyColors.error }
        if ComposerFilesShelf.isArchive(file) { return MeeshyColors.warning }
        return file.kind == .audio ? MeeshyColors.indigo300 : MeeshyColors.info
    }

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: MeeshySpacing.md) {
                Text(badge)
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .bold))
                    .foregroundStyle(MeeshyColors.indigo900)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .frame(minWidth: 34)
                    .padding(.horizontal, MeeshySpacing.xs)
                    .padding(.vertical, MeeshySpacing.xs)
                    .background(RoundedRectangle(cornerRadius: MeeshyRadius.xxs).fill(tone))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(file.name)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Text(meta)
                        .font(MeeshyFont.relative(MeeshyFont.smallSize))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                if isPreparing {
                    ProgressView().controlSize(.small)
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.sm)
            .frame(minHeight: MeeshyControlSize.tapTarget + MeeshySpacing.sm)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(MeeshyColors.surfaceFill(isDark: colorScheme == .dark)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(file.name), \(meta)")
        .accessibilityValue(isPreparing
            ? String(localized: "composer.files.preparing", defaultValue: "Préparation du fichier", bundle: .main) : "")
        .accessibilityHint(String(localized: "composer.panel.attachHint", defaultValue: "Le joint au message", bundle: .main))
    }
}
