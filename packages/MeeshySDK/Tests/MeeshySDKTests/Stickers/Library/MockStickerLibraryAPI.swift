import Foundation
@testable import MeeshySDK

/// La bibliothèque des témoins : elle se souvient, PAR COMPTE, de ce qu'on lui a téléversé — une source rangée se
/// résout ensuite pour ce compte-là seulement — et compte chaque appel. Aucune requête ne quitte l'appareil.
actor MockStickerLibraryAPI: StickerLibraryAPIProviding {
    private(set) var resolveCallCount = 0
    private(set) var uploads: [StickerLibraryUpload] = []
    private(set) var uploadAccounts: [String] = []
    private var known: [String: [StickerSourceKey: String]]
    private var failUploadsAfter: Int?
    var resolveError: Error?
    var uploadError: Error?

    init(known: [StickerSourceKey: String] = [:], for userID: String = StickerLibraryAccount.testA.userID) {
        self.known = [userID: known]
    }

    func failResolve(with error: Error?) { resolveError = error }
    func failUpload(with error: Error?) { uploadError = error }
    /// Après `count` téléversements réussis, le serveur refuse (le seau de débit est vide).
    func refuseUploads(after count: Int) { failUploadsAfter = count }

    private var heldResolves: [CheckedContinuation<Void, Never>]?

    /// Les résolutions suivantes attendent `releaseResolves()` : un vol reste OUVERT tant que le témoin le veut.
    func holdResolves() { heldResolves = [] }

    func releaseResolves() {
        let held = heldResolves ?? []
        heldResolves = nil
        held.forEach { $0.resume() }
    }

    func resolve(_ sourceKey: StickerSourceKey, account: StickerLibraryAccount) async throws -> String? {
        resolveCallCount += 1
        if heldResolves != nil {
            await withCheckedContinuation { heldResolves?.append($0) }
        }
        await Task.yield()
        if let resolveError { throw resolveError }
        return known[account.userID]?[sourceKey]
    }

    func upload(_ upload: StickerLibraryUpload, account: StickerLibraryAccount) async throws -> String {
        if let uploadError { throw uploadError }
        if let failUploadsAfter, uploads.count >= failUploadsAfter { throw StickerLibraryAPIError.status(429) }
        uploads.append(upload)
        uploadAccounts.append(account.userID)
        let id = Self.publicID(uploads.count)
        known[account.userID, default: [:]][upload.sourceKey] = id
        return id
    }

    /// Un identifiant opaque de la forme d'une `UserStickerRef` : 32 hexadécimaux minuscules.
    static func publicID(_ index: Int) -> String {
        String(format: "%032lx", index)
    }
}

/// Un compteur partagé entre le témoin et une fermeture `@Sendable`.
actor StickerReadCounter {
    private(set) var count = 0
    func increment() { count += 1 }
}

extension StickerLibraryAccount {
    static let testA = StickerLibraryAccount(userID: "user-a", bearerToken: "token-a", serverOrigin: "https://a.example")
    static let testB = StickerLibraryAccount(userID: "user-b", bearerToken: "token-b", serverOrigin: "https://b.example")
}
