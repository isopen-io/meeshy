import Foundation

/// **Ce qu'un store occupe sur le disque** : ses fichiers, et les débuts des
/// téléchargements interrompus (#26836).
///
/// Mesurer, purger et évincer partent de cette même liste : ce que les Réglages
/// annoncent est ce qu'un vidage rend. Les fichiers cachés du store (les épingles,
/// l'étagère elle-même) n'en sont pas des entrées.
struct DiskCacheInventory: Sendable {
    struct Item: Equatable {
        let url: URL
        let bytes: Int
        let modifiedAt: Date
        /// Le début d'un transfert coupé, et non un fichier entier.
        let isInterrupted: Bool

        var fileName: String { url.lastPathComponent }
    }

    let directory: URL
    let partials: PartialDownloadShelf

    func items() -> [Item] {
        files() + partials.entries().map {
            Item(url: partials.fileURL(for: $0.fileKey), bytes: $0.bytes, modifiedAt: $0.modifiedAt, isInterrupted: true)
        }
    }

    private func files() -> [Item] {
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
        guard let enumerator = FileManager.default.enumerator(
            at: directory,
            includingPropertiesForKeys: Array(keys),
            options: [.skipsHiddenFiles]
        ) else { return [] }
        return enumerator.compactMap { item in
            guard let url = item as? URL,
                  let values = try? url.resourceValues(forKeys: keys),
                  let bytes = values.fileSize,
                  let modifiedAt = values.contentModificationDate else { return nil }
            return Item(url: url, bytes: bytes, modifiedAt: modifiedAt, isInterrupted: false)
        }
    }
}
