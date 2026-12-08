import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que l'hôte sert de l'onglet Fichiers** (#22447, écran P3) : le filtre tenu par le panneau, les fichiers
/// déjà passés par Meeshy, et l'ingestion qui reçoit le fichier choisi (la même voie qu'un dépôt ou un collage).
struct ComposerFilesWiring {
    var filter: ComposerFilesFilter
    var onFilter: (ComposerFilesFilter) -> Void
    let model: ComposerRecentFilesModel
    let attach: ([ComposerIngest]) -> Void
    var me: String?
}

extension ComposerFilesWiring {
    /// **Ce que la barre sert** : l'onglet Fichiers en ligne quand son hôte reçoit les fichiers (`onIngest`, la voie
    /// d'un dépôt, qui garde la règle de l'invité) et que la graine offre les fichiers ; sinon l'onglet garde sa porte.
    @MainActor
    static func bar(offer: ComposerAttachmentOffer, model: ComposerRecentFilesModel,
                    selection: Binding<ComposerDrawerSelection>, onIngest: (([ComposerIngest]) -> Void)?,
                    onInteraction: (() -> Void)?, me: String? = AuthManager.shared.currentUser?.id) -> ComposerFilesWiring? {
        guard offer.file, let onIngest else { return nil }
        return ComposerFilesWiring(filter: selection.wrappedValue.filesFilter,
                                   onFilter: { selection.wrappedValue.filesFilter = $0 },
                                   model: model,
                                   attach: { onInteraction?(); onIngest($0) },
                                   me: me)
    }
}

/// Les fichiers déjà passés par Meeshy, lus une fois de la base locale (cache d'abord, jamais le réseau), et le
/// fichier en cours de préparation (un double toucher ne le joint pas deux fois).
@MainActor
final class ComposerRecentFilesModel: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE → double-free au démontage hors d'une tâche.
    nonisolated deinit {}

    @Published private(set) var files: [ShareableFileAttachment] = []
    @Published private(set) var isLoaded = false
    @Published private(set) var preparing: String?

    private let read: @Sendable () async -> [ShareableFileAttachment]

    init(read: @escaping @Sendable () async -> [ShareableFileAttachment] = ComposerRecentFilesModel.liveRead) {
        self.read = read
    }

    func load() async {
        guard !isLoaded else { return }
        files = await read()
        isLoaded = true
    }

    /// Prépare une copie locale du fichier et la remet à `attach` ; `false` si elle n'a pas pu être faite.
    @discardableResult
    func pick(_ file: ShareableFileAttachment, attach: ([ComposerIngest]) -> Void,
              copy: (ShareableFileAttachment) async throws -> URL = ComposerFileCopier.copy) async -> Bool {
        guard preparing == nil else { return false }
        preparing = file.attachmentId
        defer { preparing = nil }
        guard let url = try? await copy(file) else { return false }
        attach([.file(url: url, name: file.name, mime: file.mimeType)])
        return true
    }

    nonisolated static let liveRead: @Sendable () async -> [ShareableFileAttachment] = {
        await read(DependencyContainer.shared.messagePersistence)
    }

    /// La base locale, lue hors du fil principal.
    @concurrent
    private nonisolated static func read(_ persistence: MessagePersistenceActor) async -> [ShareableFileAttachment] {
        (try? ShareableFileAttachments.read(in: persistence)) ?? []
    }
}

/// La copie locale d'un fichier déjà passé par Meeshy : celle du cache audio quand elle existe, sinon téléchargée.
/// Le fichier rendu est dans notre conteneur, sous son nom d'origine ; l'ingestion en devient propriétaire.
nonisolated enum ComposerFileCopier {
    static func copy(_ file: ShareableFileAttachment) async throws -> URL {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("composer-files", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let destination = folder.appendingPathComponent(safeName(file.name))
        if file.kind == .audio, let cached = await CacheCoordinator.shared.audio.localFileURL(for: file.fileUrl) {
            try FileManager.default.copyItem(at: cached, to: destination)
            return destination
        }
        guard let remote = MeeshyConfig.resolveMediaURL(file.fileUrl) else { throw URLError(.badURL) }
        let (downloaded, response) = try await URLSession.shared.download(from: remote)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw URLError(.badServerResponse)
        }
        try FileManager.default.moveItem(at: downloaded, to: destination)
        return destination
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
    var tint: Color = MeeshyColors.brandPrimary
    let onBrowse: () -> Void

    @ObservedObject private var model: ComposerRecentFilesModel

    init(wiring: ComposerFilesWiring, tint: Color = MeeshyColors.brandPrimary, onBrowse: @escaping () -> Void) {
        self.wiring = wiring
        self.tint = tint
        self.onBrowse = onBrowse
        _model = ObservedObject(wrappedValue: wiring.model)
    }

    var body: some View {
        content.task { await model.load() }
    }

    @ViewBuilder
    private var content: some View {
        let shown = ComposerFilesShelf.shown(model.files, filter: wiring.filter)
        if model.isLoaded, shown.isEmpty {
            ScrollView(.vertical, showsIndicators: false) {
                MeeshyStateBlock(
                    kind: .empty,
                    title: wiring.filter == .recents
                        ? String(localized: "composer.files.empty", defaultValue: "Aucun fichier passé par Meeshy", bundle: .main)
                        : String(localized: "composer.files.emptyType", defaultValue: "Aucun fichier de ce type", bundle: .main),
                    primary: MeeshyStateBlockAction(title: ComposerFilesFilter.browseLabel, systemImage: "folder") { onBrowse() },
                    art: .none, tint: tint, announces: false, systemImage: "doc")
                    .padding(.vertical, MeeshySpacing.lg)
            }
        } else {
            list(shown)
        }
    }

    private func list(_ shown: [ShareableFileAttachment]) -> some View {
        let marks = ComposerFilesShelf.marks(for: shown)
        return ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(spacing: MeeshySpacing.sm) {
                    ForEach(shown) { file in
                        ComposerFileRow(file: file, badge: ComposerFilesShelf.badge(for: file),
                                        meta: ComposerFileMeta.text(for: file, me: wiring.me),
                                        tone: ComposerFileRow.tone(for: file),
                                        isPreparing: model.preparing == file.attachmentId) { pick(file) }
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

    private func pick(_ file: ShareableFileAttachment) {
        HapticFeedback.light()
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
        .accessibilityHint(String(localized: "composer.files.rowHint", defaultValue: "Joint ce fichier au message", bundle: .main))
    }
}
