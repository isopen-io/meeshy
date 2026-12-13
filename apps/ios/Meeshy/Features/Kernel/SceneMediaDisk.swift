import Foundation
import MeeshySDK

/// Où la liste de mes scènes se relit après un redémarrage (#23119).
nonisolated protocol SceneMediaPersisting: Sendable {
    @concurrent func load(_ key: String) async -> CacheResult<[KernelService.SceneMedia]>
    @concurrent func save(_ items: [KernelService.SceneMedia], for key: String) async
    /// À la déconnexion : la liste de mes scènes quitte le disque avec le compte.
    @concurrent func purge() async
}

/// Le disque de mes scènes : le magasin GRDB commun, chiffré comme les stories du cache — la liste dit ce que j'ai
/// publié, y compris en audience restreinte. La clé porte le compte.
nonisolated struct SceneMediaDisk: SceneMediaPersisting {
    static let policy = CachePolicy(ttl: .days(30), staleTTL: .minutes(5), maxItemCount: ScenePages.keptLimit, storageLocation: .grdb)
    private static let store = GRDBCacheStore<String, StoredSceneMedia>(
        policy: policy, db: AppDatabase.shared.databaseWriter, namespace: "srcscenes", encrypted: true)

    @concurrent func load(_ key: String) async -> CacheResult<[KernelService.SceneMedia]> {
        switch await Self.store.load(for: key) {
        case .fresh(let stored, let age): return .fresh(stored.compactMap(\.sceneMedia), age: age)
        case .stale(let stored, let age): return .stale(stored.compactMap(\.sceneMedia), age: age)
        case .expired: return .expired
        case .empty: return .empty
        }
    }

    @concurrent func save(_ items: [KernelService.SceneMedia], for key: String) async {
        await bestEffort("sceneMediaDisk.store.save", category: .cache) { try await Self.store.save(items.map(StoredSceneMedia.init), for: key) }
    }

    @concurrent func purge() async {
        await Self.store.invalidateAll()
    }
}

/// La forme gardée d'un média de scène : `KernelService.SceneMedia` ne se lit que depuis la passerelle, sa copie se
/// relit par le même décodeur, avec les mêmes clés.
nonisolated struct StoredSceneMedia: Codable, CacheIdentifiable, Sendable {
    struct Origin: Codable, Sendable {
        let postId: String
        let type: String
        let createdAt: Date
        let mediaIndex: Int
        let mediaCount: Int
        let copiesEphemeralSource: Bool?
        let excerpt: String?
    }

    let id: String
    let mimeType: String
    let fileUrl: String
    let thumbnailUrl: String?
    let thumbHash: String?
    let width: Int?
    let height: Int?
    let duration: Int?
    let fileSize: Int?
    let originalName: String?
    let origin: Origin

    init(_ media: KernelService.SceneMedia) {
        let o = media.origin
        id = media.id
        mimeType = media.mimeType
        fileUrl = media.fileUrl
        thumbnailUrl = media.thumbnailUrl
        thumbHash = media.thumbHash
        width = media.width
        height = media.height
        duration = media.duration
        fileSize = media.fileSize
        originalName = media.originalName
        origin = Origin(postId: o.postId, type: o.type, createdAt: o.createdAt, mediaIndex: o.mediaIndex,
                        mediaCount: o.mediaCount, copiesEphemeralSource: o.copiesEphemeralSource, excerpt: o.excerpt)
    }

    /// Le média tel que la passerelle l'aurait servi ; `nil` si la forme a changé depuis qu'il a été gardé.
    var sceneMedia: KernelService.SceneMedia? {
        guard let data = try? MeeshyCoders.encoder(.api).encode(self) else { return nil }
        return try? MeeshyCoders.decoder(.api).decode(KernelService.SceneMedia.self, from: data)
    }
}
