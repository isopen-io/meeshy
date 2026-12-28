import Foundation
import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

/// Où finit une sélection de l'espace Meeshy en plein écran (planche K4, #22820).
nonisolated enum MeeshySpaceExit: String, CaseIterable, Identifiable, Sendable {
    case send, publish, keep, save

    var id: String { rawValue }
}

/// Ce que le Kernel garde d'une sélection : les fichiers d'une conversation, ou le lien d'une publication (#26059).
enum MeeshySpaceKeep: Equatable {
    case files([MediaSaveRequest])
    case link(KernelPublicationMark)
}

/// **Un média choisi dans l'espace Meeshy en plein écran** : sa clé, le fichier que la tuile a joint, et la publication
/// d'où il vient.
struct MeeshySpacePiece: Identifiable, Equatable {
    let key: String
    let url: URL
    /// La publication d'une scène : le Kernel n'en garde que le lien. `nil` pour un média de conversation.
    let mark: KernelPublicationMark?
    /// De qui vient un média de conversation, et de quand.
    var provenance: KernelProvenance?

    var id: String { key }
    var isScene: Bool { key.hasPrefix(SourcePieceKey.scene("").rawValue) }
    var mimeType: String { UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream" }
    var kind: AttachmentKind { AttachmentKind(mimeType: mimeType) }

    /// Le fichier déjà sur l'appareil, pour l'album : une scène est une œuvre composée, un média de conversation non.
    /// Une publication sans auteur connu, comme la copie de la story d'un autre, sort sans nom, jamais au mien.
    var saveRequest: MediaSaveRequest {
        Self.request(for: url, kind: kind, mimeType: mimeType, origin: isScene ? .composed : .transmitted,
                     authorUsername: mark?.author.isEmpty == true ? "" : nil)
            .from(provenance?.author, at: provenance?.date)
    }

    static func request(for url: URL, kind: AttachmentKind, mimeType: String, origin: MediaOrigin,
                        authorUsername: String? = nil) -> MediaSaveRequest {
        MediaSaveRequest(kind: kind, origin: origin, remoteURLString: url.absoluteString,
                         suggestedFileName: url.lastPathComponent, authorUsername: authorUsername, mimeType: mimeType)
    }
}

/// **La sélection de l'espace Meeshy en plein écran** (#22820) : numérotée dans l'ordre des touchers, elle dit
/// lesquelles des quatre destinations peuvent l'emporter. Une destination qui ne peut pas agir est absente (loi 3).
@MainActor
final class MeeshySpaceTaking: ObservableObject {
    nonisolated deinit {}
    @Published private(set) var pieces: [MeeshySpacePiece] = []
    @Published private(set) var isChoosing = false
    private var marks: [String: KernelPublicationMark] = [:]
    private var provenances: [String: KernelProvenance] = [:]
    private var handedOver = false
    private let discard: (URL) -> Void

    init(discard: @escaping (URL) -> Void = { SourceFiles.discard($0) }) {
        self.discard = discard
    }

    var attached: [String] { pieces.map(\.key) }

    func choose() { isChoosing = true }

    /// La publication de la tuile touchée, dite avant que son fichier n'arrive.
    func note(_ key: String, mark: KernelPublicationMark) {
        marks[key] = mark
    }

    func note(_ key: String, provenance: KernelProvenance) {
        provenances[key] = provenance
    }

    /// Un fichier joint par une tuile. Sans clé, il ne pourrait ni se numéroter ni se retirer : il n'entre pas.
    func take(_ urls: [URL]) {
        for url in urls {
            guard let key = SourceFiles.sourceKey(of: url), !attached.contains(key) else { discard(url); continue }
            pieces.append(MeeshySpacePiece(key: key, url: url, mark: marks[key], provenance: provenances[key]))
            isChoosing = true
        }
    }

    func remove(_ key: String) {
        pieces.filter { $0.key == key }.forEach { discard($0.url) }
        pieces.removeAll { $0.key == key }
    }

    func cancel() {
        if !handedOver { pieces.forEach { discard($0.url) } }
        pieces = []
        isChoosing = false
        handedOver = false
    }

    /// Un envoi ou une publication lit encore les fichiers une fois l'écran refermé : ils restent.
    func handOver() { handedOver = true }

    /// Le studio ne sème qu'UN média, et l'album ne reçoit que des photos et des vidéos ; un son seul s'exporte.
    /// Le lien d'une publication demande une passerelle qui les garde.
    func exits(offersKernel: Bool, keepsLinks: Bool) -> [MeeshySpaceExit] {
        guard !pieces.isEmpty else { return [] }
        return MeeshySpaceExit.allCases.filter { exit in
            switch exit {
            case .send: return true
            case .publish: return pieces.count == 1 && ComposableAttachment.form(mimeType: pieces[0].mimeType) != nil
            case .keep:
                switch keep {
                case .files: return offersKernel
                case .link: return offersKernel && keepsLinks
                case nil: return false
                }
            case .save: return pieces.count == 1 || pieces.allSatisfy { MediaSaveCoordinator.savesStraightToAlbum($0.kind) }
            }
        }
    }

    var incoming: ShareIncoming {
        ShareIncoming(media: pieces.map { piece in
            let size = (try? piece.url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
            return ShareIncomingMedia(id: piece.key, mimeType: piece.mimeType, bytes: size, fileURL: piece.url,
                                      originalName: piece.url.lastPathComponent)
        }, text: nil)
    }

    /// Un lot du Kernel tient des fichiers OU un lien : des médias de conversation seuls, ou les scènes d'UNE publication.
    /// `nil` pour un mélange, ou pour deux publications.
    var keep: MeeshySpaceKeep? {
        guard let first = pieces.first else { return nil }
        guard pieces.contains(where: \.isScene) else { return .files(pieces.map(\.saveRequest)) }
        guard let mark = first.mark, pieces.allSatisfy({ $0.isScene && $0.mark?.postId == mark.postId }) else { return nil }
        return .link(mark)
    }

    /// « Enregistrer » : l'album d'affilée pour les photos et les vidéos ; un autre fichier, seul, choisit sa destination.
    func save(with coordinator: MediaSaveCoordinator) async {
        let requests = pieces.map(\.saveRequest)
        guard requests.allSatisfy({ MediaSaveCoordinator.savesStraightToAlbum($0.kind) }) else {
            if let only = requests.first { coordinator.requestSave(only) }
            return
        }
        for request in requests {
            await coordinator.pick(.photoLibrary, request: request)
            if case .failed = coordinator.lastOutcome { return }
        }
    }
}
