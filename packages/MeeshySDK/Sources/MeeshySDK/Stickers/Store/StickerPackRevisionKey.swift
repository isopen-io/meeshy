import Foundation

/// **Le nom d'un manifeste (#23143, #23147)** : la paire (slug, version) que cite une référence de pack et que
/// rend `GET /sticker-packs/installed/revisions`. Une version est immuable : la paire désigne les mêmes octets
/// pour toujours, d'où un fichier par paire, gardé sans expiration.
///
/// Elle nomme un fichier de l'appareil, donc elle ne se forme que d'un slug de pack (le motif d'un slug, au
/// plus `maxPackSlugLength`, aucun nom réservé) et d'une version de `1…maxRev`.
public struct StickerPackRevisionKey: Hashable, Sendable, Codable, CustomStringConvertible {
    public let slug: String
    public let rev: Int

    public init?(slug: String, rev: Int) {
        guard slug.utf16.count <= StickerPackRevisionLimits.maxPackSlugLength, StickerRefPattern.isSlug(slug),
              !StickerPackRevisionLimits.reservedSlugs.contains(slug),
              (1...StickerPackRevisionLimits.maxRev).contains(rev) else { return nil }
        self.slug = slug
        self.rev = rev
    }

    /// La version que cite une référence de pack, si son slug peut porter un manifeste.
    public init?(citedBy ref: PackStickerRef) {
        self.init(slug: ref.pack, rev: ref.rev)
    }

    public var description: String { "\(slug)@\(rev)" }

    /// Le nom du fichier de son manifeste, le même sur les trois plateformes : `<slug>@<rev>.json`.
    var fileName: String { "\(description).json" }

    private enum CodingKeys: String, CodingKey { case slug, rev }

    public init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        let slug = try fields.decode(String.self, forKey: .slug)
        let rev = try fields.decode(Int.self, forKey: .rev)
        guard let key = StickerPackRevisionKey(slug: slug, rev: rev) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath,
                                                    debugDescription: "\(slug)@\(rev) ne nomme aucun manifeste"))
        }
        self = key
    }

    /// Les paires d'une liste `{ "revisions": [ { "slug", "rev" } ] }` — la réponse des packs installés, sans son
    /// enveloppe, et l'index du cache pré-rempli —, dans leur ordre. Ce qui n'est pas une paire, et ce qui
    /// répète une paire déjà lue, s'efface : une entrée inconnue n'empêche pas de lire les autres. `nil` quand
    /// la liste elle-même manque.
    static func list(in value: StickerJSONValue?) -> [StickerPackRevisionKey]? {
        guard case .array(let entries)? = value?["revisions"] else { return nil }
        var seen = Set<StickerPackRevisionKey>()
        return entries.compactMap { entry -> StickerPackRevisionKey? in
            guard case .string(let slug)? = entry["slug"],
                  let rev = entry["rev"]?.integer(in: 1...StickerPackRevisionLimits.maxRev),
                  let key = StickerPackRevisionKey(slug: slug, rev: rev),
                  seen.insert(key).inserted else { return nil }
            return key
        }
    }
}
