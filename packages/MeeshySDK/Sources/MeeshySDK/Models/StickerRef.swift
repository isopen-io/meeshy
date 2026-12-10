import Foundation

/// **L'adresse d'un sticker** (#23141, #23147) — miroir de `StickerRef`
/// (`packages/shared/types/sticker-ref.ts`) : ce qu'un message transporte d'un
/// sticker, jamais l'image. Quatre genres : un item d'une version de pack, un
/// sticker de la bibliothèque d'un compte, un emoji, un média de fournisseur.
///
/// Le décodage est STRUCTUREL : la passerelle a déjà lu la référence par la loi
/// partagée (`readStickerRef`) avant de la servir. La clé d'un emoji, elle, se
/// calcule ICI avant l'envoi, et suit donc la loi partagée vecteur pour vecteur
/// (`StickerEmojiKey`) : une clé que la passerelle ne lirait pas ferait tomber
/// le sticker entier.
public enum StickerRef: Codable, Equatable, Hashable, Sendable {
    case pack(Pack)
    case user(id: String, alt: String)
    case emoji(key: String)
    case provider(Provider)

    public struct Pack: Codable, Equatable, Hashable, Sendable {
        public let pack: String
        public let rev: Int
        public let key: String
        public let alt: String
        public let lang: String?
        public let slots: [String: String]?

        public init(pack: String, rev: Int, key: String, alt: String, lang: String?, slots: [String: String]?) {
            self.pack = pack
            self.rev = rev
            self.key = key
            self.alt = alt
            self.lang = lang
            self.slots = slots
        }
    }

    public struct Provider: Codable, Equatable, Hashable, Sendable {
        public let provider: String
        public let media: String
        public let slug: String
        public let title: String
        public let width: Int
        public let height: Int

        public init(provider: String, media: String, slug: String, title: String, width: Int, height: Int) {
            self.provider = provider
            self.media = media
            self.slug = slug
            self.title = title
            self.width = width
            self.height = height
        }
    }

    /// La référence d'un emoji tapé ou choisi ; `nil` si le texte n'est pas un emoji.
    public static func emoji(glyph: String) -> StickerRef? {
        StickerEmojiKey.key(for: glyph).map { .emoji(key: $0) }
    }

    private enum CodingKeys: String, CodingKey { case kind, id, alt, key }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "pack": self = .pack(try Pack(from: decoder))
        case "user": self = .user(id: try c.decode(String.self, forKey: .id), alt: try c.decode(String.self, forKey: .alt))
        case "emoji": self = .emoji(key: try c.decode(String.self, forKey: .key))
        case "provider": self = .provider(try Provider(from: decoder))
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "genre de référence inconnu")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .pack(let pack):
            try c.encode("pack", forKey: .kind)
            try pack.encode(to: encoder)
        case .user(let id, let alt):
            try c.encode("user", forKey: .kind)
            try c.encode(id, forKey: .id)
            try c.encode(alt, forKey: .alt)
        case .emoji(let key):
            try c.encode("emoji", forKey: .kind)
            try c.encode(key, forKey: .key)
        case .provider(let provider):
            try c.encode("provider", forKey: .kind)
            try provider.encode(to: encoder)
        }
    }
}

/// **Ce qu'une référence dessine**, résolu par UNE fonction (#23147). Un emoji
/// se dessine par son glyphe. Les autres genres attendent l'actif que leur
/// servira leur lot (manifeste de pack #23144, bibliothèque #23150, KLIPY
/// #23146) : d'ici là le lecteur garde le descripteur hérité, et l'emoji de
/// repli de la référence quand il en a un.
public enum StickerRefRendering: Equatable, Sendable {
    case glyph(String)
    case unavailable(alt: String?)

    public static func resolve(_ ref: StickerRef) -> StickerRefRendering {
        switch ref {
        case .emoji(let key):
            return StickerEmojiKey.glyph(for: key).map(StickerRefRendering.glyph) ?? .unavailable(alt: nil)
        case .pack(let pack): return .unavailable(alt: pack.alt)
        case .user(_, let alt): return .unavailable(alt: alt)
        case .provider: return .unavailable(alt: nil)
        }
    }
}

/// **La clé d'un emoji** — miroir de `emojiStickerKey` / `emojiGlyphFromStickerKey`
/// (`packages/shared/types/sticker-ref.ts`) : les points de code en hexadécimal
/// minuscule, sans zéro de tête, joints par « - ». Rejoue les vecteurs
/// `emojiKey`, `emojiKeyRefused` et `emojiKeyUnreadable`.
public enum StickerEmojiKey {
    private typealias Range = ClosedRange<UInt32>

    static let maxCodePoints = 16

    private static let scalars: [Range] = [
        0x00A9...0x00A9, 0x00AE...0x00AE, 0x203C...0x203C, 0x2049...0x2049, 0x2122...0x2122,
        0x2139...0x2139, 0x2194...0x2199, 0x21A9...0x21AA, 0x231A...0x231B, 0x2328...0x2328,
        0x23CF...0x23CF, 0x23E9...0x23F3, 0x23F8...0x23FA, 0x24C2...0x24C2, 0x25AA...0x25AB,
        0x25B6...0x25B6, 0x25C0...0x25C0, 0x25FB...0x25FE, 0x2600...0x27BF, 0x2934...0x2935,
        0x2B05...0x2B07, 0x2B1B...0x2B1C, 0x2B50...0x2B50, 0x2B55...0x2B55, 0x3030...0x3030,
        0x303D...0x303D, 0x3297...0x3297, 0x3299...0x3299, 0x1F000...0x1FFFD,
    ]
    private static let components: [Range] = [0x200D...0x200D, 0x20E3...0x20E3, 0xFE0E...0xFE0F]
    private static let keycapBases: [Range] = [0x0023...0x0023, 0x002A...0x002A, 0x0030...0x0039]
    private static let flagTags: Range = 0xE0020...0xE007E
    private static let flagBase: UInt32 = 0x1F3F4
    private static let cancelTag: UInt32 = 0xE007F
    private static let zeroWidthJoiner: UInt32 = 0x200D
    private static let emojiPresentation: UInt32 = 0xFE0F
    private static let combiningKeycap: UInt32 = 0x20E3
    private static let tagOffset: UInt32 = 0xE0000
    private static let subdivisionFlags: Set<String> = ["gbeng", "gbsct", "gbwls"]

    /// La clé du glyphe, ou `nil` s'il n'est pas un emoji.
    public static func key(for glyph: String) -> String? {
        guard glyph.utf16.count <= maxCodePoints * 2 else { return nil }
        let points = glyph.unicodeScalars.map(\.value)
        guard isEmojiSequence(points) else { return nil }
        return points.map { String($0, radix: 16) }.joined(separator: "-")
    }

    /// Le glyphe d'une clé, ou `nil` si elle n'en désigne aucun.
    public static func glyph(for key: String) -> String? {
        let parts = key.split(separator: "-", omittingEmptySubsequences: false)
        guard !parts.isEmpty, parts.count <= maxCodePoints, parts.allSatisfy(isHexCodePoint) else { return nil }
        let points = parts.compactMap { UInt32($0, radix: 16) }
        guard points.count == parts.count, isEmojiSequence(points) else { return nil }
        let scalars = points.compactMap(Unicode.Scalar.init)
        guard scalars.count == points.count else { return nil }
        return String(String.UnicodeScalarView(scalars))
    }

    private static func isHexCodePoint(_ part: Substring) -> Bool {
        guard (1...6).contains(part.count), let first = part.first, first != "0" else { return false }
        return part.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) }
    }

    private static func inRanges(_ ranges: [Range], _ point: UInt32) -> Bool {
        ranges.contains { $0.contains(point) }
    }

    private static func closesKeycap(_ points: [UInt32], _ index: Int) -> Bool {
        let next = index + 1 < points.count ? points[index + 1] : nil
        let afterNext = index + 2 < points.count ? points[index + 2] : nil
        return next == combiningKeycap || (next == emojiPresentation && afterNext == combiningKeycap)
    }

    private static func isEmojiSequence(_ points: [UInt32]) -> Bool {
        guard !points.isEmpty, points.count <= maxCodePoints, points.last != zeroWidthJoiner,
              tagsOnlyInFlags(points) else { return false }
        return points.indices.allSatisfy { index in
            let point = points[index]
            return inRanges(scalars, point)
                || (inRanges(keycapBases, point) && closesKeycap(points, index))
                || (index > 0 && inRanges(components, point))
                || flagTags.contains(point)
                || point == cancelTag
        }
    }

    private enum TagState { case text, flag, tags, stray }

    /// Une balise ne sert qu'à un drapeau de subdivision dessiné (Angleterre, Écosse, pays de Galles).
    private static func tagsOnlyInFlags(_ points: [UInt32]) -> Bool {
        var state = TagState.text
        var spec = ""
        for point in points {
            if state == .stray { return false }
            if flagTags.contains(point) {
                guard state == .flag || state == .tags, let scalar = Unicode.Scalar(point - tagOffset) else { return false }
                state = .tags
                spec.append(Character(scalar))
            } else if point == cancelTag {
                guard state == .tags, subdivisionFlags.contains(spec) else { return false }
                state = .text
                spec = ""
            } else if state == .tags {
                return false
            } else {
                state = point == flagBase ? .flag : .text
                spec = ""
            }
        }
        return state == .text || state == .flag
    }
}
