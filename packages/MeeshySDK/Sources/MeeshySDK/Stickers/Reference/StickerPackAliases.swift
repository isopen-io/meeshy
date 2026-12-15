import Foundation

/// **Un identifiant `créateur.pack.clé`** (#23999) — `meeshy.humour.fou-rire` : trois segments en minuscules,
/// chiffres et tirets. Le miroir de `parseCanonicalStickerId` (`packages/shared/types/sticker-pack-aliases.ts`).
public struct StickerCanonicalID: Hashable, Sendable {
    public let publisher: String
    public let pack: String
    public let key: String

    public init?(_ value: String) {
        let parts = value.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3,
              StickerPackAliases.isSegment(parts[0], min: 2, max: 32),
              StickerPackAliases.isSegment(parts[1], min: 2, max: 32),
              StickerPackAliases.isSegment(parts[2], min: 1, max: 48) else { return nil }
        publisher = parts[0]
        pack = parts[1]
        key = parts[2]
    }

    public var description: String { "\(publisher).\(pack).\(key)" }
}

/// **La table d'alias des stickers (#23999, #24015)** — le découpage thématique a renommé les packs et les clés du
/// catalogue ; la table dit où chaque ancien id est passé. Générée par
/// `tools/stickers-generateurs/packs-thematiques/decoupage.ts`, servie par `GET /api/v1/sticker-packs/aliases`
/// et embarquée dans le cache pré-rempli (`StickerPrefilledCache.aliases`).
///
/// Le miroir de `resolveStickerIdentity` et `stickerPackSuccessors`
/// (`packages/shared/types/sticker-pack-aliases.ts`), qui rejoue
/// `fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json` : une identité d'hier
/// (`meeshy-fait-main/combo-fiche-0`, `fait-main.combo-fiche-0`, `cat.…`, `mee.…`, `pack.…`) rend sa place
/// d'aujourd'hui ; une identité d'aujourd'hui se rend elle-même ; une forme inconnue rend `nil`, jamais une
/// supposition.
public struct StickerPackAliases: Hashable, Sendable {
    public struct Pack: Hashable, Sendable {
        public let dir: String
        public let successors: [String]
    }

    public let publisher: String
    public let packs: [String: Pack]
    public let items: [String: String]

    /// Lit une table servie ou embarquée ; `nil` si elle n'a pas sa forme. Une entrée mal formée s'écarte seule.
    public init?(json: StickerJSONValue) {
        guard case let .object(root) = json,
              case let .number(version) = root["version"], version == 1,
              case let .string(publisher) = root["publisher"],
              case let .object(packs) = root["packs"],
              case let .object(items) = root["items"] else { return nil }
        self.publisher = publisher
        self.packs = packs.reduce(into: [:]) { read, entry in
            guard Self.isSlug(entry.key), case let .object(alias) = entry.value,
                  case let .string(dir) = alias["dir"], case let .array(successors) = alias["successors"] else { return }
            let kept = successors.compactMap { value -> String? in
                guard case let .string(slug) = value, Self.isSlug(slug) else { return nil }
                return slug
            }
            if !kept.isEmpty { read[entry.key] = Pack(dir: dir, successors: kept) }
        }
        self.items = items.reduce(into: [:]) { read, entry in
            guard case let .string(target) = entry.value, Self.address(target) != nil else { return }
            read[entry.key] = target
        }
    }

    /// Ce que désigne aujourd'hui un sticker nommé sous n'importe laquelle de ses formes ; `nil` sinon.
    public func resolve(identity: String) -> (pack: String, key: String)? {
        if identity.contains("/") {
            guard let address = Self.address(identity) else { return nil }
            return packReference(address)
        }
        if identity.hasPrefix(Self.catalogueTemplate) { return item(String(identity.dropFirst(Self.catalogueTemplate.count))) }
        if identity.hasPrefix(Self.packTemplate) {
            let rest = identity.dropFirst(Self.packTemplate.count)
            guard let dot = rest.firstIndex(of: ".") else { return nil }
            return resolve(identity: "\(rest[..<dot])/\(rest[rest.index(after: dot)...])")
        }
        if let catalogued = item(identity) { return catalogued }
        if identity.hasPrefix(Self.meeTemplate) {
            let name = identity.dropFirst(Self.meeTemplate.count)
            return Self.meeDirs.lazy.compactMap { item("\($0).\(name)") }.first
        }
        return StickerCanonicalID(identity).map { ($0.pack, $0.key) }
    }

    /// Les packs qui portent aujourd'hui ce que `slug` portait : ses successeurs, lui-même sinon ; `[]` hors forme.
    public func successors(of slug: String) -> [String] {
        guard Self.isSlug(slug) else { return [] }
        return packs[slug]?.successors ?? [slug]
    }

    private func item(_ catalogueId: String) -> (pack: String, key: String)? {
        items[catalogueId].flatMap(Self.address)
    }

    private func packReference(_ address: (pack: String, key: String)) -> (pack: String, key: String)? {
        guard let alias = packs[address.pack] else { return address }
        return item("\(alias.dir).\(address.key)")
    }

    static let catalogueTemplate = "cat."
    static let packTemplate = "pack."
    static let meeTemplate = "mee."
    static let meeDirs = ["mee", "meo", "mee-et-meo"]

    static func address(_ identity: String) -> (pack: String, key: String)? {
        let parts = identity.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2, isSlug(parts[0]), isSegment(parts[1], min: 1, max: 48) else { return nil }
        return (parts[0], parts[1])
    }

    static func isSlug(_ value: String) -> Bool { isSegment(value, min: 1, max: 32) }

    /// `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`, entre `min` et `max` caractères.
    static func isSegment(_ value: String, min: Int, max: Int) -> Bool {
        let scalars = Array(value.unicodeScalars)
        guard scalars.count >= min, scalars.count <= max, let first = scalars.first, let last = scalars.last else { return false }
        let allowed: (Unicode.Scalar) -> Bool = { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" }
        return scalars.allSatisfy(allowed) && first != "-" && last != "-"
    }
}
