import Foundation
import MeeshyE2EE
import MeeshySDK
@testable import Meeshy

/// Le chiffrement et le téléversement des pièces, simulés : un pointeur par
/// source, ou un échec. Les sources reçues disent quel fichier a été lu.
nonisolated final class StubPieceSealing: EndToEndPieceSealing, @unchecked Sendable {
    private let lock = NSLock()
    private var calls: [[EndToEndPieceSource]] = []
    private var error: (any Error)?

    var sealed: [[EndToEndPieceSource]] { lock.withLock { calls } }
    func fail(with error: any Error) { lock.withLock { self.error = error } }

    func seal(_ sources: [EndToEndPieceSource]) async throws -> [E2EEAttachmentPointer] {
        let failure = lock.withLock { () -> (any Error)? in
            calls.append(sources)
            return error
        }
        if let failure { throw failure }
        return sources.enumerated().map { index, source in
            E2EEAttachmentPointer(
                id: String(format: "6add000000000000000fff%02x", index), key: Data(repeating: 9, count: 64),
                digest: Data(repeating: 8, count: 32), size: 10, contentType: source.contentType,
                fileName: source.fileName, kind: source.kind
            )
        }
    }
}

/// Un fichier que le serveur garde en clair, tel que le lecteur de médias le rend.
nonisolated struct StubMediaSource: MediaSaveSourceResolving {
    var file: URL?

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        guard let file else { throw MediaSaveError.sourceUnavailable }
        return file
    }
}
