import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

/// **La seule sortie du Kernel** (#26952) : la feuille de partage de Meeshy, qui envoie à un contact, enregistre dans la
/// galerie ou passe à une autre app. Chaque export a ses copies à lui (`KernelExportRun`).
struct KernelExport: Identifiable {
    struct Piece {
        let id: String
        let name: String
        let mimeType: String
        let plainSize: Int
    }

    let id = UUID()
    let pieces: [Piece]
    private let read: @MainActor (Int, @escaping @MainActor (Double) -> Void) async throws -> Data

    /// `data` : le contenu déjà ouvert par la visionneuse, que l'export ne relit pas.
    init(_ entries: [KernelEntry], from model: KernelVaultModel, data: Data? = nil) {
        pieces = entries.map { Piece(id: $0.id, name: $0.manifest.shownName, mimeType: $0.manifest.mimeType, plainSize: $0.manifest.plainSize) }
        read = { [weak model] index, progress in
            if let data { return data }
            guard let model else { throw KernelLeftDuringOperation() }
            return try await model.content(of: entries[index], progress: progress)
        }
    }

    /// Une pièce retouchée, déjà en mémoire.
    init(_ retouched: KernelRetouched) {
        pieces = [Piece(id: UUID().uuidString, name: retouched.name, mimeType: retouched.mimeType, plainSize: retouched.data.count)]
        read = { _, _ in retouched.data }
    }

    var plainSize: Int { pieces.reduce(0) { $0 + $1.plainSize } }

    /// Une pièce à la fois : la mémoire n'en tient jamais deux. Une seule illisible, et rien ne sort. L'avancée compte
    /// tout ce qui sort, en octets.
    @MainActor func write(into run: KernelExportRun, progress: @escaping @MainActor (Double) -> Void = { _ in }) async throws -> [ShareIncomingMedia] {
        var written: [ShareIncomingMedia] = []
        let total = Double(max(plainSize, 1))
        var before = 0.0
        for (index, piece) in pieces.enumerated() {
            let size = Double(piece.plainSize), start = before
            let data = try await read(index) { progress((start + size * $0) / total) }
            try Task.checkCancellation()
            let url = try await run.write(data, named: piece.name)
            try Task.checkCancellation()
            written.append(ShareIncomingMedia(id: piece.id, mimeType: piece.mimeType, bytes: data.count, fileURL: url, originalName: piece.name))
            before += size
            progress(before / total)
        }
        return written
    }

    /// Ce que la feuille montre ENCORE : une pièce retirée ne sort pas.
    @MainActor static func remaining(in sheet: ShareSheetViewModel) -> [ShareIncomingMedia] {
        guard case .incoming(let incoming) = sheet.subject else { return [] }
        return incoming.media
    }
}

/// **Les copies en clair d'UN export** : protégées, dans un dossier à elles, sous leur vrai nom. Elles s'effacent quand
/// plus rien ne les tient — la feuille, un envoi qui part encore, l'enregistrement, l'avis « déjà dans le téléphone » —
/// et, au pire, avec cet objet ou au lancement suivant.
@MainActor
final class KernelExportRun: Identifiable {
    enum Hold: Hashable { case sheet, saving, notice }

    nonisolated let id = UUID()
    nonisolated let folder: URL
    private(set) var isErased = false
    private var holds: Set<Hold> = [.sheet]

    init(home: () throws -> URL = KernelExitFile.home) throws {
        folder = try home().appendingPathComponent(UUID().uuidString, isDirectory: true)
    }

    nonisolated deinit { try? FileManager.default.removeItem(at: folder) }

    func hold(_ hold: Hold) { if !isErased { holds.insert(hold) } }

    func release(_ hold: Hold) {
        holds.remove(hold)
        if holds.isEmpty { erase() }
    }

    /// La feuille fermée, un envoi en cours lit encore les copies avant de les mettre en file.
    func sheetClosed(_ sheet: ShareSheetViewModel) {
        Task {
            await sheet.sendingEnds()
            release(.sheet)
        }
    }

    func erase() {
        isErased = true
        holds = []
        try? FileManager.default.removeItem(at: folder)
    }

    func write(_ data: Data, named name: String) async throws -> URL {
        guard !isErased else { throw CancellationError() }
        let url = try await Self.write(data, named: name, in: folder)
        // Effacé pendant l'écriture : elle a pu recréer le dossier.
        guard !isErased else {
            erase()
            throw CancellationError()
        }
        return url
    }

    /// Un dossier par pièce : deux pièces du même nom ne s'écrasent pas.
    @concurrent nonisolated private static func write(_ data: Data, named name: String, in folder: URL) async throws -> URL {
        let home = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
        let url = home.appendingPathComponent(fileName(name))
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        return url
    }

    /// Le nom d'un manifeste ne sort jamais de son dossier.
    nonisolated static func fileName(_ name: String) -> String {
        let last = (name as NSString).lastPathComponent
        return ["", ".", "..", "/"].contains(last) ? "Meeshy" : last
    }
}

/// Prépare les copies, puis ouvre la feuille de Meeshy.
struct KernelExportFlow: ViewModifier {
    @Binding var asked: KernelExport?
    @StateObject private var saver = MediaSaveCoordinator(exitGate: .open)
    @State private var preparing: Task<Void, Never>?
    /// Un enregistrement à la fois : le suivant attend son tour.
    @State private var saving: Task<Void, Never>?
    @State private var shared: Ready?
    /// L'export dont la feuille est ouverte, pour l'effacer quand elle s'est fermée.
    @State private var opened: Ready?
    /// L'export que l'avis « déjà dans le téléphone » concerne.
    @State private var noticed: KernelExportRun?
    /// Ce qui se prépare depuis assez longtemps pour se voir.
    @State private var waiting: Waiting?
    @State private var patience: Task<Void, Never>?
    @State private var refusal: String?

    private struct Waiting {
        let plainSize: Int
        var progress: Double
    }

    private struct Ready: Identifiable {
        let run: KernelExportRun
        let sheet: ShareSheetViewModel
        var id: UUID { run.id }
    }

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: asked?.id) { _, id in
                guard id != nil, let export = asked else { return }
                asked = nil
                prepare(export)
            }
            .overlay { if let waiting { wait(waiting) } }
            .sheet(item: $shared, onDismiss: dismissed) { sheet($0) }
            .modifier(KernelRefusalAlert(message: $refusal))
            .mediaSaveFlow(saver)
            .adaptiveOnChange(of: saver.alreadyInPhone == nil) { _, answered in
                if answered { noticeAnswered() }
            }
            .onDisappear {
                giveUp()
                closed()
                noticeAnswered()
            }
    }

    private func prepare(_ export: KernelExport) {
        giveUp()
        patience = Task {
            do { try await Task.sleep(for: KernelViewerCopy.patience) } catch { return }
            waiting = Waiting(plainSize: export.plainSize, progress: 0)
        }
        preparing = Task {
            do {
                let run = try KernelExportRun()
                do {
                    let pieces = try await export.write(into: run) { progress in
                        if !Task.isCancelled { waiting?.progress = progress }
                    }
                    endWait()
                    let ready = Ready(run: run, sheet: ShareSheetViewModel(subject: .incoming(ShareIncoming(media: pieces, text: nil))))
                    closed()
                    opened = ready
                    shared = ready
                } catch {
                    run.erase()
                    throw error
                }
            } catch {
                guard !Task.isCancelled else { return }
                endWait()
                refusal = KernelViewerCopy.failed
            }
        }
    }

    private func giveUp() {
        preparing?.cancel()
        endWait()
    }

    private func endWait() {
        patience?.cancel()
        waiting = nil
    }

    /// Une pièce encore au serveur se télécharge d'abord : l'anneau le dit, et le toucher y renonce.
    private func wait(_ waiting: Waiting) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyMediaTransferControl(state: .downloading(progress: waiting.progress), isPlayable: false, size: .s48, onCancel: giveUp)
            KernelReceivedText(failed: false, progress: waiting.progress, plainSize: waiting.plainSize)
        }
        .padding(MeeshySpacing.xl)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .accessibilityIdentifier("kernel.export.transfer")
    }

    private func sheet(_ ready: Ready) -> some View {
        ShareSheetView(
            model: ready.sheet,
            actions: ShareSheetHostActions(
                onOpenConversation: { conversation in
                    shared = nil
                    NotificationCenter.default.post(name: .meeshyNavigateToConversation, object: conversation.id)
                },
                onSave: { save(ready) },
                onShareOut: { KernelExport.remaining(in: ready.sheet).compactMap(\.fileURL) }
            ),
            onDismiss: { shared = nil }
        )
        .modifier(KernelPrivacyShield())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    /// La feuille se ferme avant que la galerie ait lu les copies : l'enregistrement les tient.
    private func save(_ ready: Ready) {
        let requests = KernelExport.remaining(in: ready.sheet).compactMap { piece in
            piece.fileURL.map { MeeshySpacePiece.request(for: $0, kind: AttachmentKind(mimeType: piece.mimeType), mimeType: piece.mimeType, origin: .transmitted) }
        }
        let run = ready.run, saver = saver, before = saving
        run.hold(.saving)
        saving = Task {
            await before?.value
            await saver.processingEnds()
            await saver.saveInTurn(requests)
            if saver.alreadyInPhone != nil {
                noticed?.release(.notice)
                run.hold(.notice)
                noticed = run
            }
            run.release(.saving)
        }
    }

    /// Un export suivant a pu prendre la place pendant que cette feuille se fermait : il garde ses copies.
    private func dismissed() {
        if opened?.id != shared?.id { closed() }
    }

    private func closed() {
        guard let ready = opened else { return }
        opened = nil
        ready.run.sheetClosed(ready.sheet)
    }

    /// Une copie demandée malgré l'avis se lit encore : elle finit d'abord.
    private func noticeAnswered() {
        guard let run = noticed else { return }
        noticed = nil
        let saver = saver
        Task {
            await saver.processingEnds()
            run.release(.notice)
        }
    }
}

enum KernelExportCopy {
    static var export: String { String(localized: "kernel.export", defaultValue: "Exporter") }
}

/// Ce qu'une ligne dit d'un document ou d'un son : son type, sa durée, sa taille.
nonisolated enum KernelEntryDetail {
    static func text(_ manifest: KernelManifest) -> String {
        [type(of: manifest), manifest.durationMs.map { MediaFormat.duration(Double($0) / 1000) }, MediaFormat.bytes(Int64(manifest.plainSize))]
            .compactMap { $0 }.joined(separator: " · ")
    }

    static func type(of manifest: KernelManifest) -> String? {
        let named = (manifest.name as NSString).pathExtension
        let ext = named.isEmpty ? UTType(mimeType: manifest.mimeType)?.preferredFilenameExtension : named
        return ext?.uppercased()
    }
}
