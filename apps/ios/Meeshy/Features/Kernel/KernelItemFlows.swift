import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Les copies en clair qu'une action fait sortir du Kernel** (#26895) : protégées, écrites au dernier moment, et
/// effacées dès que l'action est finie.
@MainActor
final class KernelItemCopies: ObservableObject {
    nonisolated deinit {}
    private(set) var files: [URL] = []

    func write(_ data: Data, of entry: KernelEntry) async -> URL? {
        let item = KernelPickedItem(data: data, name: entry.manifest.shownName, mimeType: entry.manifest.mimeType)
        let written = await SceneKernelExit.files(of: [item])
        files += written
        return written.first
    }

    func adopt(_ url: URL) { files.append(url) }

    /// L'hôte s'en charge désormais : elle ne s'efface plus ici.
    func handOver(_ url: URL) { files.removeAll { $0 == url } }

    func erase() {
        files.forEach { try? FileManager.default.removeItem(at: $0) }
        files = []
    }
}

/// Une pièce retouchée, telle qu'elle part : une image se réencode, une vidéo est le fichier de l'éditeur.
struct KernelRetouched {
    let data: Data
    let mimeType: String
    let name: String

    init?(_ media: ComposerReturnedMedia, name: String) {
        let base = (name as NSString).deletingPathExtension
        switch media {
        case .image(let image):
            guard let data = image.jpegData(compressionQuality: 0.92) else { return nil }
            self.init(data: data, mimeType: "image/jpeg", name: base + ".jpg")
        case .video(let url):
            guard let data = try? Data(contentsOf: url, options: .alwaysMapped) else { return nil }
            self.init(data: data, mimeType: MimeTypeResolver.mimeType(forURL: url), name: base + "." + url.pathExtension)
        }
    }

    private init(data: Data, mimeType: String, name: String) {
        self.data = data
        self.mimeType = mimeType
        self.name = name
    }
}

/// **Ce que le menu d'un élément déclenche** (#26895) : retoucher, publier, supprimer. Les écrans sont ceux du reste
/// de l'app. La sortie du Kernel a son propre parcours (`KernelExportFlow`).
struct KernelItemFlows: ViewModifier {
    @Binding var asked: KernelItemRequest?
    let model: KernelVaultModel
    /// Le panneau qui choisit ; `nil` : le Kernel est ouvert pour gérer.
    let deliver: (@MainActor (KernelPickEvent) -> Void)?
    let onDelivered: () -> Void
    /// La seule sortie du Kernel ; `nil` : ce compte n'exporte pas.
    let onExport: ((KernelExport) -> Void)?

    @StateObject private var copies = KernelItemCopies()
    @State private var deleting: KernelEntry?
    @State private var retouching: Retouching?
    /// Retouchée, la pièce part une fois l'éditeur fermé.
    @State private var retouched: KernelRetouched?
    @State private var refusal: String?

    private struct Retouching: Identifiable {
        let id = UUID()
        let entry: KernelEntry
        let source: ConversationRetouchSource
    }

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: asked) { _, request in
                guard let request else { return }
                asked = nil
                begin(request)
            }
            .fullScreenCover(item: $retouching, onDismiss: leave) { retouch($0) }
            .modifier(KernelItemQuestion(deleting: $deleting, onDelete: delete))
            .modifier(KernelRefusalAlert(message: $refusal))
            .onDisappear(perform: copies.erase)
    }

    private func begin(_ request: KernelItemRequest) {
        switch request.action {
        case .delete: deleting = request.entry
        case .edit: Task { await openRetouch(request.entry) }
        case .scene: Task { await compose(request.entry) }
        case .place, .select, .export: break
        }
    }

    // MARK: - Les copies

    private func content(of entry: KernelEntry) async -> Data? {
        do {
            return try await model.content(of: entry)
        } catch {
            refusal = KernelViewerCopy.failed
            model.handle(error)
            return nil
        }
    }

    private func copy(of entry: KernelEntry) async -> URL? {
        guard let data = await content(of: entry) else { return nil }
        return await copies.write(data, of: entry)
    }

    // MARK: - Modifier

    private func openRetouch(_ entry: KernelEntry) async {
        if entry.manifest.mimeType.hasPrefix("image/") {
            guard let data = await content(of: entry) else { return }
            guard let image = await KernelGalleryContent.decoded(data) else { return refusal = KernelViewerCopy.failed }
            retouching = Retouching(entry: entry, source: .image(image))
        } else if let url = await copy(of: entry) {
            retouching = Retouching(entry: entry, source: .video(url))
        }
    }

    private func retouch(_ piece: Retouching) -> some View {
        ConversationPieceRetouch(source: piece.source, onDone: { finish(piece, with: $0) },
                                 onRemove: { abandon() }, onCancel: { abandon() })
    }

    private func abandon() {
        retouching = nil
        copies.erase()
    }

    /// Dans un panneau, la pièce retouchée rejoint ce qu'on compose ; sinon, elle s'exporte, ou se publie sans ce droit.
    private func finish(_ piece: Retouching, with media: ComposerReturnedMedia) {
        guard let retouched = KernelRetouched(media, name: piece.entry.manifest.shownName) else {
            abandon()
            return refusal = KernelViewerCopy.failed
        }
        if case .video(let url) = media { copies.adopt(url) }
        guard let deliver else {
            self.retouched = retouched
            return retouching = nil
        }
        let id = UUID().uuidString
        deliver(.started(KernelPickStart(id: id, name: retouched.name, mimeType: retouched.mimeType, thumbnail: nil)))
        deliver(.delivered(id: id, KernelPickedItem(data: retouched.data, name: retouched.name, mimeType: retouched.mimeType, arrivalId: id)))
        abandon()
        onDelivered()
    }

    /// L'éditeur parti : une feuille ne s'ouvre pas pendant qu'il se ferme.
    private func leave() {
        guard let piece = retouched else { return }
        retouched = nil
        if let onExport {
            onExport(KernelExport(piece))
            copies.erase()
        } else {
            Task { await publish(piece) }
        }
    }

    // MARK: - Publier

    private func publish(_ piece: KernelRetouched) async {
        let item = KernelPickedItem(data: piece.data, name: piece.name, mimeType: piece.mimeType)
        guard let url = await SceneKernelExit.files(of: [item]).first else { return copies.erase() }
        copies.adopt(url)
        await openStudio(url, mimeType: piece.mimeType, id: UUID().uuidString)
        copies.erase()
    }

    /// Le studio s'ouvre par la porte des pièces venues d'ailleurs, qui referme d'abord le Kernel.
    private func compose(_ entry: KernelEntry) async {
        guard let url = await copy(of: entry) else { return }
        await openStudio(url, mimeType: entry.manifest.mimeType, id: entry.id)
    }

    private func openStudio(_ url: URL, mimeType: String, id: String) async {
        guard let seed = await ComposerMediaSeeding.seed(forFile: url, mimeType: mimeType) else {
            copies.erase()
            return refusal = KernelViewerCopy.failed
        }
        copies.handOver(url)
        ShareComposeHandoffConsumer.shared.hand(seed, id: id) { try? FileManager.default.removeItem(at: url) }
    }

    // MARK: - Supprimer

    private func delete(_ entry: KernelEntry) {
        Task { if await !model.deletes(entry) { refusal = model.lastError } }
    }
}

/// La question du menu : la suppression est définitive.
private struct KernelItemQuestion: ViewModifier {
    @Binding var deleting: KernelEntry?
    let onDelete: (KernelEntry) -> Void

    func body(content: Content) -> some View {
        content
            .alert(KernelHomeCopy.deleteQuestion(1), isPresented: Self.shown($deleting), presenting: deleting) { entry in
                Button(KernelHomeCopy.delete, role: .destructive) { onDelete(entry) }
                Button(KernelHomeCopy.cancel, role: .cancel) {}
            }
    }

    private static func shown(_ entry: Binding<KernelEntry?>) -> Binding<Bool> {
        Binding(get: { entry.wrappedValue != nil }, set: { if !$0 { entry.wrappedValue = nil } })
    }
}
