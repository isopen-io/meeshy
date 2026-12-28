import CryptoKit
import Foundation

/// Un dossier ouvert : sa clé, et sa clé de dépôt prouvée.
public struct KernelDepositFolder: Sendable {
    let folderKey: SymmetricKey
    let depositKey: KernelDepositKey

    public init(folderKey: SymmetricKey, depositKey: KernelDepositKey) {
        self.folderKey = folderKey
        self.depositKey = depositKey
    }
}

/// Des ajouts sans code à remettre sous la clé de leur dossier. Un dossier fermé, ou sans clé prouvée, ne se juge pas : ses
/// ajouts ne sont ni convertis ni déclarés illisibles.
public struct KernelDepositConversion: Equatable, Sendable {
    public let items: [KernelConvertedDeposit]
    /// Ce qui ne s'est pas ouvert, et que la passerelle ne sait pas encore.
    public let unreadable: [String]

    public var isEmpty: Bool { items.isEmpty && unreadable.isEmpty }

    public init(of page: [KernelUnconvertedDeposit], in folders: [String: KernelDepositFolder]) {
        self.init(of: page, in: folders) { try KernelCrypto.wrapDepositedItemKey($0, folderKey: $1, clientItemId: $2) }
    }

    /// La passerelle efface le sceau d'origine en échange de l'enveloppe : chacune se ROUVRE avant de partir.
    init(of page: [KernelUnconvertedDeposit], in folders: [String: KernelDepositFolder],
         wrap: (SymmetricKey, SymmetricKey, String) throws -> String) {
        var items: [KernelConvertedDeposit] = []
        var unreadable: [String] = []
        for row in page {
            guard let folder = folders[row.folder] else { continue }
            guard let dek = try? folder.depositKey.itemKey(sealed: row.depositSeal, keyId: row.depositKeyId, clientItemId: row.clientItemId) else {
                if !row.unreadable { unreadable.append(row.id) }
                continue
            }
            guard let wrapped = try? wrap(dek, folder.folderKey, row.clientItemId),
                  let reopened = try? KernelCrypto.unwrapDepositedItemKey(wrapped, folderKey: folder.folderKey, clientItemId: row.clientItemId),
                  reopened == dek else { continue }
            items.append(KernelConvertedDeposit(id: row.id, wrappedDek: wrapped))
        }
        self.items = items
        self.unreadable = unreadable
    }
}
