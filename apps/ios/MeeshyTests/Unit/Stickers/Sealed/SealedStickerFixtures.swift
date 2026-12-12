import Foundation
import XCTest
import MeeshySDK

/// Les fabriques du sticker scellé (#23431) : un manifeste `mee@3` à deux items — `salut` (une variante pour
/// toutes les langues) et `instant-soleil` (deux zones, `temp` puis `ville`) —, son empreinte, et un magasin de
/// manifestes qui ne sert que ce qu'on lui donne.
nonisolated enum SealedStickerFixtures {
    static let digest = String(repeating: "5e", count: 32)
    static let otherDigest = String(repeating: "a1", count: 32)

    static func zone(_ slot: String, defaultText: String, maxLength: Int = 12) -> [String: Any] {
        [
            "slot": slot, "label": slot, "box": ["x": 64, "y": 352, "width": 384, "height": 96],
            "defaultText": defaultText, "maxLength": maxLength, "maxLines": 1, "minFontSize": 20, "maxFontSize": 64,
            "color": "#1c1941", "weight": "black", "align": "center",
        ]
    }

    static func revision(price: Int? = nil) throws -> StickerPackRevision {
        let variant: [String: Any] = ["lang": "*", "format": "lottie", "sha256": String(repeating: "0f", count: 32), "bytes": 512]
        var manifest: [String: Any] = [
            "pack": "mee", "rev": 3,
            "publisher": ["slug": "meeshy", "name": "Meeshy", "verified": true, "official": true],
            "names": ["fr": ["name": "Mee", "description": "Le colibri"]],
            "items": [
                ["key": "salut", "titles": ["fr": "Salut"], "alt": "👋",
                 "meaning": ["keywords": ["fr": ["salut"]]], "variants": [variant]],
                ["key": "instant-soleil", "titles": ["fr": "Soleil"], "alt": "☀️",
                 "meaning": ["keywords": ["fr": ["soleil"]]], "variants": [variant],
                 "zones": [zone("temp", defaultText: "30°"), zone("ville", defaultText: "Ici")]],
            ],
        ]
        if let price { manifest["price"] = price }
        let data = try JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys])
        return try JSONDecoder().decode(StickerPackRevision.self, from: data)
    }

    static func manifest(digest: String = SealedStickerFixtures.digest, price: Int? = nil) throws -> StickerPackManifest {
        StickerPackManifest(revision: try revision(price: price), digest: digest)
    }

    static func pack(_ key: String = "instant-soleil", alt: String = "🌞", slots: [String: String] = ["ville": "Dakar", "temp": "31°"]) throws -> PackStickerRef {
        try XCTUnwrap(PackStickerRef(pack: "mee", rev: 3, key: key, alt: alt, slots: slots))
    }
}

/// Un magasin de manifestes qui ne sert que ce qu'on lui donne, et compte les téléchargements.
nonisolated final class StubStickerManifests: StickerPackManifestProviding, @unchecked Sendable {
    private let lock = NSLock()
    private let stored: StickerPackManifest?
    private let remote: StickerPackManifest?
    private var downloads = 0

    init(stored: StickerPackManifest? = nil, remote: StickerPackManifest? = nil) {
        self.stored = stored
        self.remote = remote
    }

    var downloadCount: Int { lock.withLock { downloads } }

    func storedManifest(_ key: StickerPackRevisionKey) async -> StickerPackManifest? {
        stored.flatMap { Self.serves($0, key) }
    }

    func manifest(_ key: StickerPackRevisionKey) async throws -> StickerPackManifest {
        if let kept = stored.flatMap({ Self.serves($0, key) }) { return kept }
        lock.withLock { downloads += 1 }
        guard let fetched = remote.flatMap({ Self.serves($0, key) }) else { throw StickerStoreError.unreachable }
        return fetched
    }

    private static func serves(_ manifest: StickerPackManifest, _ key: StickerPackRevisionKey) -> StickerPackManifest? {
        manifest.revision.pack == key.slug && manifest.revision.rev == key.rev ? manifest : nil
    }
}
