import Foundation

/// **Une combinaison de stickers (#22857)** — trois stickers nommés par leur
/// `templateId` : la moitié qui ouvre (`a`), celle qui complète (`b`), et le
/// sticker entier que leur réunion affiche (`fusion`).
///
/// `key` vaut `calin` pour une combinaison Meeshy, `<pack>.<nom>` pour celle
/// d'un créateur. Un créateur peut nommer un sticker qu'il n'a pas dessiné :
/// compléter une moitié existante par la sienne, ou réunir autrement des
/// stickers déjà publiés.
public struct StickerCombination: Equatable, Hashable, Sendable, Codable {
    public let key: String
    public let a: String
    public let b: String
    public let fusion: String
    /// Le sticker entier tel que son pack le sert (#22861,
    /// `PublishedStickerCombination.fusionItem`) : son image, et son film s'il
    /// en a un. Lire une fusion n'exige pas de posséder le pack, donc la table
    /// des créateurs l'apporte avec la combinaison. `nil` pour une combinaison
    /// du catalogue Meeshy, dont le film vient de l'index des films.
    public let fusionItem: StickerPackItem?

    public init(key: String, a: String, b: String, fusion: String, fusionItem: StickerPackItem? = nil) {
        self.key = key
        self.a = a
        self.b = b
        self.fusion = fusion
        self.fusionItem = fusionItem
    }

    enum CodingKeys: String, CodingKey { case key, a, b, fusion, fusionItem }

    /// Un `fusionItem` illisible se lit comme une absence : la combinaison
    /// reste, et c'est à qui l'affiche de dire s'il sait la montrer sans lui.
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.key = try container.decode(String.self, forKey: .key)
        self.a = try container.decode(String.self, forKey: .a)
        self.b = try container.decode(String.self, forKey: .b)
        self.fusion = try container.decode(String.self, forKey: .fusion)
        self.fusionItem = try? container.decodeIfPresent(StickerPackItem.self, forKey: .fusionItem)
    }

    public func templateId(of role: StickerHalf.Role) -> String {
        role == .a ? a : b
    }
}

/// Ce qu'une entrée du catalogue Meeshy dit d'un sticker à deux
/// (`u: { key, role }` dans `core.json`) : une moitié qui ouvre, celle qui
/// complète, ou leur fusion.
public struct StickerCatalogueDuo: Equatable, Hashable, Sendable, Codable {

    public enum Role: String, Sendable, Codable {
        case a
        case b
        case fusion
    }

    public let key: String
    public let role: Role

    public init(key: String, role: Role) {
        self.key = key
        self.role = role
    }
}

/// Ce que la table lit d'une entrée de `core.json` : son identifiant
/// (`<dossier>.<nom>`) et, s'il se joue à deux, son duo. Un duo illisible — un
/// rôle qu'un binaire plus ancien ne connaît pas — se lit comme une absence de
/// duo : le sticker reste un sticker ordinaire, et le catalogue reste lisible.
public struct StickerCatalogueDuoEntry: Equatable, Sendable, Decodable {
    public let id: String
    public let duo: StickerCatalogueDuo?

    public init(id: String, duo: StickerCatalogueDuo?) {
        self.id = id
        self.duo = duo
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case duo = "u"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try container.decode(String.self, forKey: .id)
        self.duo = try? container.decode(StickerCatalogueDuo.self, forKey: .duo)
    }
}

/// **La table des combinaisons (#22857)** — quels stickers se complètent, et
/// quel sticker leur réunion affiche.
///
/// Miroir Swift de `stickerCombinationTable` et de ses lectures
/// (`packages/shared/utils/sticker-combinations.ts`) ;
/// `StickerCombinationVectorTests` rejoue le fichier de vecteurs commun
/// (`packages/shared/fixtures/sticker-combinations/sticker-combinations.vectors.json`).
///
/// La table est publique, comme le catalogue : lire une fusion n'exige pas de
/// posséder le pack qui la propose. Deux garde-fous tiennent la loi
/// d'appariement déterministe : une clé ne désigne qu'une combinaison, et deux
/// stickers n'ont qu'une fusion. La première déclarée l'emporte, et la table dit
/// ce qu'elle a refusé et pourquoi.
public struct StickerCombinationTable: Equatable, Sendable {

    public enum Refusal: String, Sendable, Codable, CaseIterable {
        case malformed
        case fusionIsAHalf = "fusion-is-a-half"
        case keyTaken = "key-taken"
        case pairTaken = "pair-taken"
    }

    public struct Refused: Equatable, Sendable {
        public let combination: StickerCombination
        public let reason: Refusal
    }

    public static let empty = StickerCombinationTable([])

    public let combinations: [StickerCombination]
    public let refused: [Refused]
    private let halvesByTemplate: [String: [StickerHalf]]
    private let byKey: [String: StickerCombination]

    /// Les combinaisons se présentent dans l'ordre de leur publication : la première l'emporte.
    public init(_ declared: [StickerCombination]) {
        var admitted: [StickerCombination] = []
        var refused: [Refused] = []
        for combination in declared {
            if let reason = Self.refusal(of: combination, admitted: admitted) {
                refused.append(Refused(combination: combination, reason: reason))
            } else {
                admitted.append(combination)
            }
        }
        var halves: [String: [StickerHalf]] = [:]
        for combination in admitted {
            halves[combination.a, default: []].append(StickerHalf(key: combination.key, role: .a))
            halves[combination.b, default: []].append(StickerHalf(key: combination.key, role: .b))
        }
        self.combinations = admitted
        self.refused = refused
        self.halvesByTemplate = halves
        self.byKey = Dictionary(admitted.map { ($0.key, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// Les moitiés que porte un message, d'après le `templateId` de son sticker.
    /// Vide pour tout ce qui n'est pas une moitié.
    public func halves(ofTemplateId templateId: String?) -> [StickerHalf] {
        guard let templateId else { return [] }
        return halvesByTemplate[templateId] ?? []
    }

    /// Les stickers qui portent au moins une moitié.
    public var templateIdsOfHalves: Set<String> {
        Set(halvesByTemplate.keys)
    }

    /// La combinaison admise sous cette clé.
    public func combination(forKey key: String) -> StickerCombination? {
        byKey[key]
    }

    /// Le sticker entier qu'affiche la fusion d'une combinaison.
    public func fusionTemplateId(forKey key: String) -> String? {
        byKey[key]?.fusion
    }

    /// Les stickers à proposer en premier à qui est invité à compléter une
    /// moitié, dans l'ordre des compléments, sans doublon.
    public func templateIds(completing complements: [StickerHalf]) -> [String] {
        var seen = Set<String>()
        return complements.compactMap { half in
            guard let templateId = byKey[half.key]?.templateId(of: half.role),
                  seen.insert(templateId).inserted
            else { return nil }
            return templateId
        }
    }

    /// Les combinaisons que le catalogue Meeshy déclare sur ses entrées, dans
    /// l'ordre où il les ouvre. Un duo incomplet, ou dont deux stickers
    /// réclament le même rôle, n'est pas une combinaison.
    public static func combinations(ofCatalogue entries: [StickerCatalogueDuoEntry]) -> [StickerCombination] {
        var seen = Set<String>()
        let keys = entries.compactMap { entry -> String? in
            guard let key = entry.duo?.key, seen.insert(key).inserted else { return nil }
            return key
        }
        return keys.compactMap { key in
            guard let a = onlyTemplateId(in: entries, key: key, role: .a),
                  let b = onlyTemplateId(in: entries, key: key, role: .b),
                  let fusion = onlyTemplateId(in: entries, key: key, role: .fusion)
            else { return nil }
            return StickerCombination(key: key, a: a, b: b, fusion: fusion)
        }
    }

    private static func onlyTemplateId(
        in entries: [StickerCatalogueDuoEntry],
        key: String,
        role: StickerCatalogueDuo.Role
    ) -> String? {
        let found = entries.filter { $0.duo?.key == key && $0.duo?.role == role }
        guard found.count == 1, let only = found.first else { return nil }
        return StickerCatalogueTemplate.prefix + only.id
    }

    private static func refusal(of combination: StickerCombination, admitted: [StickerCombination]) -> Refusal? {
        guard isKey(combination.key), !combination.a.isEmpty, !combination.b.isEmpty, !combination.fusion.isEmpty else {
            return .malformed
        }
        if combination.fusion == combination.a || combination.fusion == combination.b {
            return .fusionIsAHalf
        }
        if admitted.contains(where: { $0.key == combination.key }) {
            return .keyTaken
        }
        if admitted.contains(where: { samePair($0, combination) }) {
            return .pairTaken
        }
        return nil
    }

    private static func samePair(_ left: StickerCombination, _ right: StickerCombination) -> Bool {
        (left.a == right.a && left.b == right.b) || (left.a == right.b && left.b == right.a)
    }

    /// `calin` ou `<pack>.<nom>` : un ou deux segments de minuscules, de chiffres et de tirets.
    static func isKey(_ text: String) -> Bool {
        let segments = text.split(separator: ".", omittingEmptySubsequences: false)
        return (1...2).contains(segments.count) && segments.allSatisfy { StickerCatalogueTemplate.isSegment($0) }
    }
}
