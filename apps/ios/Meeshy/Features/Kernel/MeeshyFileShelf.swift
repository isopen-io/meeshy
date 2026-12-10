import Foundation
import MeeshySDK

/// **L'étagère des fichiers déjà passés par Meeshy** (#23119) : avant tout téléchargement d'un document, d'un son,
/// d'une vidéo ou d'une image retrouvés dans mes conversations, on regarde si l'appareil l'a déjà — dans son
/// propre disque (`files`, par compte), ou dans les caches médias du SDK (images, sons, vidéos) sous l'une de ses
/// adresses. Ce qui se télécharge s'y garde en COPIE : l'appelant reste propriétaire de son fichier.
///
/// La clé du disque `files` porte le compte : un fichier gardé pour Alice ne se sert jamais à Bob, et sans compte
/// rien ne se garde ni ne se sert.
nonisolated protocol KeptFilesPurging: Sendable {
    /// À la déconnexion : les fichiers gardés quittent l'appareil avec le compte.
    @concurrent func purgeKept() async
}

nonisolated struct MeeshyFileShelf: KeptFilesPurging {
    static let filesPolicy = CachePolicy(ttl: .months(6), staleTTL: nil, maxItemCount: nil,
                                         storageLocation: .disk(subdir: "Files", maxBytes: 300_000_000))
    static let filesStore = DiskCacheStore(policy: filesPolicy, memoryBudgetBytes: 4 * 1024 * 1024,
                                           networkTransfer: .streamedToFile)
    /// L'étagère de l'app : le disque `files` et les caches médias du SDK.
    static func current() async -> MeeshyFileShelf {
        let media = CacheCoordinator.shared
        return MeeshyFileShelf(images: await media.images, audio: await media.audio, video: await media.video,
                               files: filesStore)
    }

    let images: DiskCacheStore
    let audio: DiskCacheStore
    let video: DiskCacheStore
    let files: DiskCacheStore

    /// Le fichier déjà sur l'appareil pour l'une de ces adresses, dans le cache (à copier, jamais à déplacer).
    func localCopy(of addresses: [String], mimeType: String, owner: String?) async -> URL? {
        if let owner = Self.owner(owner) {
            for address in addresses {
                if let kept = await files.localFileURL(for: Self.key(address, owner: owner)) { return kept }
            }
        }
        guard let media = mediaStore(for: mimeType) else { return nil }
        for address in addresses {
            if let cached = await media.localFileURL(for: address) { return cached }
        }
        return nil
    }

    /// Garde une copie d'un fichier téléchargé, sous son adresse, pour ce compte.
    func keep(_ file: URL, address: String, mimeType: String, owner: String?) async {
        guard let owner = Self.owner(owner) else { return }
        await files.seed(copyingLocalFile: file, for: Self.key(address, owner: owner))
    }

    /// Copie le fichier déjà sur l'appareil vers `destination` (son dossier créé) ; `nil` s'il n'y est pas.
    func handOver(_ addresses: [String], mimeType: String, owner: String?, to destination: URL) async -> URL? {
        guard Self.staysInItsFolder(destination),
              let cached = await localCopy(of: addresses, mimeType: mimeType, owner: owner) else { return nil }
        let manager = FileManager.default
        do {
            try manager.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            if manager.fileExists(atPath: destination.path) { try manager.removeItem(at: destination) }
            try manager.copyItem(at: cached, to: destination)
            return destination
        } catch {
            return nil
        }
    }

    /// Une destination remise nomme un FICHIER de son dossier : jamais « . », « .. » ni un nom vide, qui
    /// feraient effacer puis écraser le dossier lui-même ou son parent.
    static func staysInItsFolder(_ destination: URL) -> Bool {
        let leaf = destination.lastPathComponent
        guard destination.isFileURL, !destination.hasDirectoryPath,
              !leaf.isEmpty, leaf != ".", leaf != "..", !leaf.contains("/") else { return false }
        let folder = destination.deletingLastPathComponent().standardizedFileURL.path
        return destination.standardizedFileURL.deletingLastPathComponent().path == folder
    }

    /// Les caches médias du SDK se vident par `CacheCoordinator.reset()` ; seul le disque `files` est à l'app.
    @concurrent func purgeKept() async {
        await files.invalidateAll()
    }

    private func mediaStore(for mimeType: String) -> DiskCacheStore? {
        if mimeType.hasPrefix("image/") { return images }
        if mimeType.hasPrefix("audio/") { return audio }
        if mimeType.hasPrefix("video/") { return video }
        return nil
    }

    private static func owner(_ owner: String?) -> String? {
        guard let owner, !owner.isEmpty else { return nil }
        return owner
    }

    /// Le nom du fichier garde l'extension de l'adresse : le cache la reprend pour nommer son fichier.
    private static func key(_ address: String, owner: String) -> String {
        "meeshy-file://" + owner + "/" + address
    }
}

/// **Ce que le panneau d'ajout garde pour un compte, purgé à sa déconnexion** (#23119) : les recherches dans mes
/// conversations (mémoire et disque), la liste de mes scènes (mémoire et disque) et les documents gardés. Les clés
/// portent le compte, mais un compte qui se déconnecte ne laisse rien derrière lui sur l'appareil.
enum SourcesAccountCaches {
    static func purgeForLogout(conversations: ConversationSourceStore = .shared,
                               scenes: SceneMediaCache = .shared,
                               files: (any KeptFilesPurging)? = nil,
                               memo: ConversationSourceMemo = .shared) async {
        memo.purge()
        await conversations.purge()
        await scenes.purge()
        let kept: any KeptFilesPurging
        if let files { kept = files } else { kept = await MeeshyFileShelf.current() }
        await kept.purgeKept()
    }
}
