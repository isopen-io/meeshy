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

/// **Un média choisi dans l'espace Meeshy en plein écran** : sa clé, le fichier que la tuile a joint, et ce que le
/// Kernel en garderait.
struct MeeshySpacePiece: Identifiable, Equatable {
    let key: String
    let url: URL
    /// `nil` : une scène que le Kernel refuse (la copie de la story d'un autre).
    let keep: MediaSaveRequest?

    var id: String { key }
    var isScene: Bool { key.hasPrefix(SourcePieceKey.scene("").rawValue) }
    var mimeType: String { UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream" }
    var kind: AttachmentKind { AttachmentKind(mimeType: mimeType) }

    /// Le fichier déjà sur l'appareil, pour l'album : une scène est une œuvre composée, un média de conversation non.
    var saveRequest: MediaSaveRequest { Self.request(for: url, kind: kind, mimeType: mimeType, origin: isScene ? .composed : .transmitted) }

    static func request(for url: URL, kind: AttachmentKind, mimeType: String, origin: MediaOrigin) -> MediaSaveRequest {
        MediaSaveRequest(kind: kind, origin: origin, remoteURLString: url.absoluteString,
                         suggestedFileName: url.lastPathComponent, mimeType: mimeType)
    }
}

/// **La sélection de l'espace Meeshy en plein écran** (#22820) : numérotée dans l'ordre des touchers, elle dit
/// lesquelles des quatre destinations peuvent l'emporter. Une destination qui ne peut pas agir est absente (loi 3).
@MainActor
final class MeeshySpaceTaking: ObservableObject {
    nonisolated deinit {}
    @Published private(set) var pieces: [MeeshySpacePiece] = []
    @Published private(set) var isChoosing = false
    private var keeps: [String: MediaSaveRequest] = [:]
    private var handedOver = false
    private let discard: (URL) -> Void

    init(discard: @escaping (URL) -> Void = { SourceFiles.discard($0) }) {
        self.discard = discard
    }

    var attached: [String] { pieces.map(\.key) }

    func choose() { isChoosing = true }

    /// Ce que la tuile touchée laisserait au Kernel, dit avant que son fichier n'arrive.
    func note(_ key: String, keep: MediaSaveRequest?) {
        keeps[key] = keep
    }

    /// Un fichier joint par une tuile. Sans clé, il ne pourrait ni se numéroter ni se retirer : il n'entre pas.
    func take(_ urls: [URL]) {
        for url in urls {
            guard let key = SourceFiles.sourceKey(of: url), !attached.contains(key) else { discard(url); continue }
            let piece = MeeshySpacePiece(key: key, url: url, keep: keeps[key])
            pieces.append(piece.isScene ? piece : MeeshySpacePiece(key: key, url: url, keep: piece.saveRequest))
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
    func exits(offersKernel: Bool) -> [MeeshySpaceExit] {
        guard !pieces.isEmpty else { return [] }
        return MeeshySpaceExit.allCases.filter { exit in
            switch exit {
            case .send: return true
            case .publish: return pieces.count == 1 && ComposableAttachment.form(mimeType: pieces[0].mimeType) != nil
            case .keep: return offersKernel && pieces.allSatisfy { $0.keep != nil }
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

    var keepRequests: [MediaSaveRequest] { pieces.compactMap(\.keep) }

    /// Des scènes seules viennent d'une publication ; un média de conversation parmi elles, d'une conversation.
    var keepSource: KernelKeepSource { pieces.allSatisfy(\.isScene) ? .publication : .conversation }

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
