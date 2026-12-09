import CryptoKit
import Foundation
import MeeshySDK
import UIKit

/// Vignettes déchiffrées : en MÉMOIRE seulement, bornées, vidées au verrouillage.
final class KernelThumbnailCache {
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

    func remove(_ id: String) { cache.removeObject(forKey: id as NSString) }

    func removeAll() { cache.removeAllObjects() }
}

/// Ce qu'on range dans le Kernel (N11, N15, N16). Son identifiant CLIENT et
/// sa DEK naissent avec lui, une fois : un nouvel essai retrouve l'élément du
/// premier sur la passerelle (dépôt idempotent) au lieu d'en créer un second.
/// La DEK ne quitte jamais la mémoire, et ne protège que ces octets-ci, déjà
/// en clair à côté d'elle.
struct KernelIncoming: Identifiable {
    let id = UUID()
    let clientItemId = UUID().uuidString
    let itemKey = KernelCrypto.randomKey()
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

/// Un récent ouvert hors du fil principal : sa ligne, son manifeste, sa vignette décodée.
nonisolated struct KernelOpenedRecent: Sendable {
    let row: KernelItemRow
    let manifest: KernelManifest
    let image: UIImage?
}

extension KernelVaultModel {

    // MARK: - Lister (N8)

    func loadEntries(_ category: KernelCategory) async {
        let startedAt = epoch
        do {
            let token = try session()
            let ck = try key(for: category)
            var collected: [KernelEntry] = []
            var decoded: [(id: String, image: UIImage)] = []
            var cursor: String?
            repeat {
                let page = try await service.items(category: category, cursor: cursor, session: token)
                guard epoch == startedAt else { return }
                for row in page.items {
                    guard let manifest = try? Self.manifest(of: row, categoryKey: ck) else { continue }
                    collected.append(KernelEntry(id: row.id, row: row, manifest: manifest))
                    if let thumb = manifest.thumbnail, let image = UIImage(data: thumb) { decoded.append((row.id, image)) }
                }
                cursor = page.nextCursor
            } while cursor != nil && collected.count < 2_000
            decoded.forEach { thumbnails.store($0.image, for: $0.id) }
            setEntries(collected, for: category)
        } catch {
            guard epoch == startedAt, !Self.isCancellation(error) else { return }
            handle(error)
        }
    }

    // MARK: - Récents (K2)

    /// K2 — les derniers éléments gardés. UNE page par dossier, demandée à
    /// tous les dossiers EN MÊME TEMPS (la passerelle sert les plus récents
    /// d'abord), et seuls les `limit` retenus sont déchiffrés et décodés, hors
    /// du fil principal. Rien n'est écrit dans `entries` : ouvrir un dossier le
    /// liste en entier, comme avant. Un dossier qui échoue n'efface pas les
    /// autres ; une annulation (la vue part) ne publie aucune erreur.
    func recentEntries(limit: Int = KernelRecents.limit) async -> [KernelEntry] {
        let startedAt = epoch
        do {
            let token = try session()
            let folders = KernelRecents.folders(readable: { isReadable($0) }, mode: { mode(of: $0) })
            let pages = await Self.firstPages(of: folders, service: service, session: token)
            guard epoch == startedAt else { return [] }
            if pages.rows.isEmpty, let failure = pages.failures.first(where: { !Self.isCancellation($0) }) {
                handle(failure)
                return []
            }
            let chosen = KernelRecents.latest(pages.rows, limit: limit)
            var keys: [KernelCategory: SymmetricKey] = [:]
            for category in Set(chosen.map(\.category)) { keys[category] = try key(for: category) }
            let opened = await Self.openRecents(chosen, keys: keys)
            guard epoch == startedAt else { return [] }
            opened.forEach { if let image = $0.image { thumbnails.store(image, for: $0.row.id) } }
            return opened.map { KernelEntry(id: $0.row.id, row: $0.row, manifest: $0.manifest) }
        } catch {
            guard epoch == startedAt, !Self.isCancellation(error) else { return [] }
            handle(error)
            return []
        }
    }

    /// La première page de chaque dossier, toutes en parallèle : les lignes servies, et les échecs à part.
    nonisolated private static func firstPages(of folders: [KernelCategory], service: any KernelServiceProviding,
                                               session: String) async -> (rows: [KernelItemRow], failures: [Error]) {
        await withTaskGroup(of: Result<[KernelItemRow], Error>.self) { group in
            for category in folders {
                group.addTask {
                    do { return .success(try await service.items(category: category, cursor: nil, session: session).items) }
                    catch { return .failure(error) }
                }
            }
            var rows: [KernelItemRow] = []
            var failures: [Error] = []
            for await result in group {
                switch result {
                case .success(let page): rows += page
                case .failure(let error): failures.append(error)
                }
            }
            return (rows, failures)
        }
    }

    nonisolated static func isCancellation(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        if let urlError = error as? URLError { return urlError.code == .cancelled }
        return false
    }

    @concurrent nonisolated private static func openRecents(_ rows: [KernelItemRow],
                                                            keys: [KernelCategory: SymmetricKey]) async -> [KernelOpenedRecent] {
        rows.compactMap { row in
            guard let key = keys[row.category], let manifest = try? manifest(of: row, categoryKey: key) else { return nil }
            return KernelOpenedRecent(row: row, manifest: manifest, image: manifest.thumbnail.flatMap(UIImage.init(data:)))
        }
    }

    /// Les noms déjà pris dans une catégorie (N11) : une catégorie lisible pas
    /// encore ouverte est listée d'abord, pour qu'un nouveau nom ne la répète pas.
    func takenNames(in category: KernelCategory) async -> Set<String> {
        if entries[category] == nil, isReadable(category) { await loadEntries(category) }
        return Set(entries.values.joined().map(\.manifest.name))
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
        let startedAt = epoch
        do {
            let token = try session()
            let ck = try key(for: incoming.category)
            let dek = incoming.itemKey
            // Une vidéo reçoit son affiche ici, tirée du clair en mémoire (#23119) : toutes les entrées passent par là.
            let thumbnail = await KernelThumbnail.make(from: incoming.data, mimeType: incoming.mimeType,
                                                       existing: incoming.thumbnail)
            let manifest = KernelManifest(name: incoming.name, mimeType: incoming.mimeType, plainSize: incoming.data.count,
                                          width: incoming.width, height: incoming.height, durationMs: incoming.durationMs,
                                          thumbnail: thumbnail, source: incoming.source)
            guard Self.fitsTheKernel(plainSize: incoming.data.count) else { throw KernelServiceError.unavailable }
            let partCount = KernelCrypto.partCount(plainSize: incoming.data.count)
            let clientItemId = incoming.clientItemId
            let wrappedDek = try KernelCrypto.wrapItemKey(dek, categoryKey: ck, clientItemId: clientItemId)
            let created = try await service.createItem(
                clientItemId: clientItemId, category: incoming.category,
                encryptedManifest: try KernelCrypto.sealManifest(manifest, dek: dek),
                wrappedDek: wrappedDek, cipherSize: KernelCrypto.cipherSize(plainSize: incoming.data.count),
                partCount: partCount, session: token)
            if !created.isCommitted {
                try await sendParts(of: incoming, to: created.id, partCount: partCount, dek: dek, token: token, since: startedAt)
            }
            guard epoch == startedAt else { return true }
            await loadEntries(incoming.category)
            await refresh()
            return true
        } catch {
            if epoch == startedAt { handle(error) }
            return false
        }
    }

    /// Chaque part, scellée puis envoyée à son tour, puis la validation. Un
    /// nouvel essai sur un élément en attente renvoie toutes ses parts : la
    /// passerelle les remplace, scellées sous la même DEK.
    private func sendParts(of incoming: KernelIncoming, to itemId: String, partCount: Int,
                           dek: SymmetricKey, token: String, since startedAt: Int) async throws {
        for index in 0..<partCount {
            try stillInside(since: startedAt)
            let part = try await Self.seal(incoming.data, part: index, dek: dek)
            try stillInside(since: startedAt)
            try await service.uploadPart(itemId: itemId, index: index, bytes: part, session: token)
        }
        try stillInside(since: startedAt)
        try await service.commitItem(itemId: itemId, session: token)
    }

    // MARK: - Lire (N10)

    /// Le contenu en clair d'un élément, en mémoire. Quitter le Kernel pendant
    /// la lecture la rend vaine : rien n'est remis à l'appelant.
    func content(of entry: KernelEntry) async throws -> Data {
        let startedAt = epoch
        let token = try session()
        let ck = try key(for: entry.row.category)
        let dek = try KernelCrypto.unwrapItemKey(entry.row.wrappedDek, categoryKey: ck, clientItemId: entry.row.clientItemId)
        var parts: [Data] = []
        for index in 0..<entry.row.partCount {
            parts.append(try await service.downloadPart(itemId: entry.id, index: index, session: token))
            guard epoch == startedAt else { throw KernelLeftDuringOperation() }
        }
        let data = try await Self.open(parts, dek: dek)
        guard epoch == startedAt else { throw KernelLeftDuringOperation() }
        return data
    }

    /// Quitter le Kernel (verrouillage, arrière-plan) ARRÊTE l'opération : plus
    /// aucune part ne se lit, ne se scelle ni ne part, et la DEK locale meurt avec elle.
    private func stillInside(since startedAt: Int) throws {
        guard epoch == startedAt else { throw KernelLeftDuringOperation() }
    }

    /// Ce que la passerelle accepte : au plus `KernelCrypto.maxParts` parts.
    nonisolated static func fitsTheKernel(plainSize: Int) -> Bool {
        plainSize <= KernelCrypto.maxPlainSize
    }

    /// Une part à la fois, hors du fil principal : une vidéo de réel projetée
    /// depuis son fichier ne tient jamais plus d'une part scellée en mémoire.
    @concurrent nonisolated private static func seal(_ data: Data, part: Int, dek: SymmetricKey) async throws -> Data {
        try KernelCrypto.sealPart(data, part: part, dek: dek)
    }

    @concurrent nonisolated private static func open(_ parts: [Data], dek: SymmetricKey) async throws -> Data {
        try KernelCrypto.openParts(parts, dek: dek)
    }

    func delete(_ entry: KernelEntry) async {
        do {
            try await service.deleteItem(itemId: entry.id, session: try session())
            thumbnails.remove(entry.id)
            await loadEntries(entry.row.category)
            await refresh()
        } catch {
            handle(error)
        }
    }
}
