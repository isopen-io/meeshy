import CryptoKit
import Foundation

/// Ranger des éléments gardés d'un dossier à un autre (#26896). Seule l'enveloppe de la DEK change : ni le manifeste ni le
/// contenu ne se rechiffrent.
public struct KernelKeptMoved: Sendable {
    /// Ceux qui sont dans l'autre dossier.
    public let ids: [String]
    /// Ceux qui restent : pas de ce genre, ou dont la clé ne s'ouvre pas ici. L'écran les montre, aucun ne se perd en silence.
    public let left: [KernelKeptEntry]
}

extension KernelKeptFolder {
    /// La passerelle prend au plus cela d'un coup.
    static let moveBatch = 50

    /// Lit tout le dossier, puis déplace vers `other` ce que `belongs` désigne. Rien ne part avant que tout soit lu : une ligne qui
    /// change de dossier pendant la lecture décalerait la page suivante.
    @concurrent public func move(to other: KernelKeptFolder, where belongs: @Sendable (KernelKeptEntry) -> Bool) async throws -> KernelKeptMoved {
        var moves: [KernelKeptMove] = []
        var left: [String: KernelKeptEntry] = [:]
        var order: [String] = []
        var cursor: String?
        var seen: Set<String> = []
        repeat {
            let page = try await service.keptItems(in: name, cursor: cursor, session: session)
            try await stayInside()
            for (row, entry) in zip(page.items, await entries(of: page.items, [])) {
                if belongs(entry), let move = move(row, to: other) { moves.append(move) }
                left[entry.id] = entry
                order.append(entry.id)
            }
            if let next = page.nextCursor, !seen.insert(next).inserted { throw CursorRepeated() }
            cursor = page.nextCursor
        } while cursor != nil

        var ids: [String] = []
        for start in stride(from: 0, to: moves.count, by: Self.moveBatch) {
            try await stayInside()
            ids += try await service.moveKeptItems(Array(moves[start..<min(start + Self.moveBatch, moves.count)]), from: name, to: other.name, session: session)
        }
        ids.forEach { left[$0] = nil }
        return KernelKeptMoved(ids: ids, left: order.compactMap { left[$0] })
    }

    /// `nil` : un ajout sans code pas encore remis sous la clé du dossier, ou une clé refusée. L'ancienne enveloppe ne revient pas :
    /// la nouvelle s'ouvre ici avant de partir.
    private func move(_ row: KernelKeptRow, to other: KernelKeptFolder) -> KernelKeptMove? {
        guard row.wrappedDek != nil, let dek = try? KernelCrypto.itemKey(of: row, folderKey: key, depositKey: nil),
              let wrapped = try? KernelCrypto.wrapItemKey(dek, like: row, folderKey: other.key) else { return nil }
        let moved = KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: "", wrappedDek: wrapped,
                                  createdAt: row.createdAt, origin: row.origin)
        guard (try? KernelCrypto.itemKey(of: moved, folderKey: other.key, depositKey: nil)) == dek else { return nil }
        return KernelKeptMove(id: row.id, wrappedDek: wrapped)
    }
}

// MARK: - La clé d'un genre à part

extension KernelKeptFolder {
    /// La clé du dossier, créée s'il n'existe pas. La passerelle rend celle qui est EN PLACE, et c'est elle qui sert. `nil` : il a déjà
    /// son code, posé ailleurs.
    public static func separateKey(of folder: KernelSeparateFolder, masterKey: SymmetricKey, session: String,
                                   service: any KernelKeptServiceProviding = KernelService.shared) async throws -> SymmetricKey? {
        let proposed = try KernelCrypto.wrapCategoryKey(KernelCrypto.randomKey(), with: masterKey, category: folder.rawValue)
        guard let held = try await service.ensureSeparateFolder(folder, wrappedKey: proposed, session: session) else { return nil }
        return try KernelCrypto.unwrapCategoryKey(held, with: masterKey, category: folder.rawValue)
    }

    /// La clé qu'une ouverture par le code du dossier enveloppe ; `nil` : cette ouverture n'est pas la sienne.
    public static func separateKey(of folder: KernelSeparateFolder, in grant: KernelSessionGrant, exportKey: Data, masterKey: SymmetricKey) throws -> SymmetricKey? {
        guard let wrapped = grant.folders?.first(where: { $0.folder == folder.rawValue })?.wrappedKey else { return nil }
        let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: masterKey, categoryExportKey: exportKey, category: folder.rawValue)
        return try KernelCrypto.unwrapCategoryKey(wrapped, with: wrapping, category: folder.rawValue)
    }
}
