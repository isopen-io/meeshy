import Foundation
@testable import MeeshySDK

/// La bibliothèque des témoins : elle se souvient de ce qu'on lui a téléversé — une source rangée se résout
/// ensuite — et compte chaque appel. Aucune requête ne quitte l'appareil.
actor MockStickerLibraryAPI: StickerLibraryAPIProviding {
    private(set) var resolveCallCount = 0
    private(set) var uploads: [StickerLibraryUpload] = []
    private var known: [StickerSourceKey: String]
    var resolveError: Error?
    var uploadError: Error?

    init(known: [StickerSourceKey: String] = [:]) {
        self.known = known
    }

    func failResolve(with error: Error?) { resolveError = error }
    func failUpload(with error: Error?) { uploadError = error }

    func resolve(_ sourceKey: StickerSourceKey) async throws -> String? {
        resolveCallCount += 1
        await Task.yield()
        if let resolveError { throw resolveError }
        return known[sourceKey]
    }

    func upload(_ upload: StickerLibraryUpload) async throws -> String {
        if let uploadError { throw uploadError }
        uploads.append(upload)
        let id = Self.publicID(uploads.count)
        known[upload.sourceKey] = id
        return id
    }

    /// Un identifiant opaque de la forme d'une `UserStickerRef` : 32 hexadécimaux minuscules.
    static func publicID(_ index: Int) -> String {
        String(format: "%032x", index)
    }
}

/// Un compteur partagé entre le témoin et une fermeture `@Sendable`.
actor StickerReadCounter {
    private(set) var count = 0
    func increment() { count += 1 }
}
