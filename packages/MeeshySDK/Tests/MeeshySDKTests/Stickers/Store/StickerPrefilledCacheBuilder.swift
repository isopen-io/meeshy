import Foundation
@testable import MeeshySDK

/// Écrit un cache pré-rempli à la FORME COMMUNE aux trois plateformes, dans un dossier jetable :
/// `index.json` (les paires slug/rev, la forme de `GET /sticker-packs/installed/revisions`),
/// `manifests/<slug>@<rev>.json` et `assets/<sha16>.<ext>`.
struct StickerPrefilledCacheBuilder {
    let directory: URL
    private var listed: [StickerPackRevisionKey] = []
    private var manifests: [(name: String, data: Data)] = []
    private var assets: [(name: String, data: Data)] = []
    private var index: Data?

    init(directory: URL) {
        self.directory = directory
    }

    /// Un manifeste rangé sous le nom de `key`, et inscrit à l'index.
    func manifest(_ data: Data, as key: StickerPackRevisionKey, listed: Bool = true) -> Self {
        var copy = self
        copy.manifests.append((name: "\(key.slug)@\(key.rev).json", data: data))
        if listed { copy.listed.append(key) }
        return copy
    }

    /// Un actif rangé sous le nom que sa variante adresse.
    func asset(_ data: Data, _ variant: StickerPackVariant) -> Self {
        var copy = self
        copy.assets.append((name: "\(variant.sha256.prefix(16)).\(variant.format.rawValue)", data: data))
        return copy
    }

    /// Un `index.json` écrit tel quel, à la place de celui que les manifestes inscrivent.
    func rawIndex(_ data: Data) -> Self {
        var copy = self
        copy.index = data
        return copy
    }

    func build() throws -> StickerPrefilledCache {
        let manager = FileManager.default
        let manifestsDirectory = directory.appendingPathComponent("manifests", isDirectory: true)
        let assetsDirectory = directory.appendingPathComponent("assets", isDirectory: true)
        try manager.createDirectory(at: manifestsDirectory, withIntermediateDirectories: true)
        try manager.createDirectory(at: assetsDirectory, withIntermediateDirectories: true)
        try manifests.forEach { try $0.data.write(to: manifestsDirectory.appendingPathComponent($0.name)) }
        try assets.forEach { try $0.data.write(to: assetsDirectory.appendingPathComponent($0.name)) }
        let pairs = listed.map { ["slug": $0.slug, "rev": $0.rev] as [String: Any] }
        let index = try self.index ?? JSONSerialization.data(withJSONObject: ["revisions": pairs])
        try index.write(to: directory.appendingPathComponent("index.json"))
        return StickerPrefilledCache(directory: directory)
    }
}
