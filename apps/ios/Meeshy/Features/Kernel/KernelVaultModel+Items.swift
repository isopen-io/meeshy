import CryptoKit
import Foundation
import MeeshySDK
import UIKit

/// Vignettes déchiffrées : en MÉMOIRE seulement, bornées, vidées au verrouillage.
final class KernelThumbnailCache {
    // #9694 : la deinit synthétisée serait isolée au MainActor (isolation par
    // défaut) et double-libérerait au démontage hors d'une tâche.
    nonisolated deinit {}

    static let shared = KernelThumbnailCache()
    /// Une deinit isolée au MainActor tue xctest au démontage (Swift #85663).
    nonisolated deinit {}
    private let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 300
        cache.totalCostLimit = 40 * 1024 * 1024
        return cache
    }()

    func image(for id: String) -> UIImage? { cache.object(forKey: id as NSString) }

    func store(_ image: UIImage, for id: String) {
        let cost = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        cache.setObject(image, forKey: id as NSString, cost: cost)
    }

    func removeAll() { cache.removeAllObjects() }
}

/// Ce qu'on range dans le Kernel (N11, N15, N16).
struct KernelIncoming {
    let data: Data
    let name: String
    let mimeType: String
    var category: KernelCategory
    var width: Int?
    var height: Int?
    var durationMs: Int?
    var thumbnail: Data?
    var source: String?
}

extension KernelVaultModel {

    // MARK: - Lister (N8)

    func loadEntries(_ category: KernelCategory) async {
        do {
            let token = try session()
            let ck = try key(for: category)
            var collected: [KernelEntry] = []
            var cursor: String?
            repeat {
                let page = try await KernelService.shared.items(category: category, cursor: cursor, session: token)
                for row in page.items {
                    guard let manifest = try? Self.manifest(of: row, categoryKey: ck) else { continue }
                    collected.append(KernelEntry(id: row.id, row: row, manifest: manifest))
                    if let thumb = manifest.thumbnail, let image = UIImage(data: thumb) {
                        KernelThumbnailCache.shared.store(image, for: row.id)
                    }
                }
                cursor = page.nextCursor
            } while cursor != nil && collected.count < 2_000
            setEntries(collected, for: category)
        } catch {
            handle(error)
        }
    }

    /// La DEK d'un élément est scellée sous son identifiant CLIENT : une DEK
    /// ne passe pas d'un élément à l'autre.
    nonisolated static func manifest(of row: KernelItemRow, categoryKey: SymmetricKey) throws -> KernelManifest {
        let dek = try KernelCrypto.unwrapItemKey(row.wrappedDek, categoryKey: categoryKey, clientItemId: row.clientItemId)
        return try KernelCrypto.openManifest(row.encryptedManifest, dek: dek)
    }

    // MARK: - Ranger (N11)

    /// Chiffre sur l'appareil, envoie les parts, valide. Le serveur ne reçoit
    /// que des octets scellés et une taille arrondie.
    func add(_ incoming: KernelIncoming) async -> Bool {
        isWorking = true
        defer { isWorking = false }
        do {
            let token = try session()
            let ck = try key(for: incoming.category)
            let dek = KernelCrypto.randomKey()
            let manifest = KernelManifest(name: incoming.name, mimeType: incoming.mimeType, plainSize: incoming.data.count,
                                          width: incoming.width, height: incoming.height, durationMs: incoming.durationMs,
                                          thumbnail: incoming.thumbnail, source: incoming.source)
            let parts = try await Self.seal(incoming.data, dek: dek)
            let clientItemId = UUID().uuidString
            let wrappedDek = try KernelCrypto.wrapItemKey(dek, categoryKey: ck, clientItemId: clientItemId)
            let itemId = try await KernelService.shared.createItem(
                clientItemId: clientItemId, category: incoming.category,
                encryptedManifest: try KernelCrypto.sealManifest(manifest, dek: dek),
                wrappedDek: wrappedDek, cipherSize: KernelCrypto.cipherSize(plainSize: incoming.data.count),
                partCount: parts.count, session: token)
            for (index, part) in parts.enumerated() {
                try await KernelService.shared.uploadPart(itemId: itemId, index: index, bytes: part, session: token)
            }
            try await KernelService.shared.commitItem(itemId: itemId, session: token)
            await loadEntries(incoming.category)
            await refresh()
            return true
        } catch {
            handle(error)
            return false
        }
    }

    // MARK: - Lire (N10)

    func content(of entry: KernelEntry) async throws -> Data {
        let token = try session()
        let ck = try key(for: entry.row.category)
        let dek = try KernelCrypto.unwrapItemKey(entry.row.wrappedDek, categoryKey: ck, clientItemId: entry.row.clientItemId)
        var parts: [Data] = []
        for index in 0..<entry.row.partCount {
            parts.append(try await KernelService.shared.downloadPart(itemId: entry.id, index: index, session: token))
        }
        return try await Self.open(parts, dek: dek)
    }

    /// Le chiffrement d'un fichier de plusieurs Mio ne tient pas le fil principal.
    @concurrent nonisolated private static func seal(_ data: Data, dek: SymmetricKey) async throws -> [Data] {
        try KernelCrypto.sealParts(data, dek: dek)
    }

    @concurrent nonisolated private static func open(_ parts: [Data], dek: SymmetricKey) async throws -> Data {
        try KernelCrypto.openParts(parts, dek: dek)
    }

    func delete(_ entry: KernelEntry) async {
        do {
            try await KernelService.shared.deleteItem(itemId: entry.id, session: try session())
            KernelThumbnailCache.shared.removeAll()
            await loadEntries(entry.row.category)
            await refresh()
        } catch {
            handle(error)
        }
    }
}
