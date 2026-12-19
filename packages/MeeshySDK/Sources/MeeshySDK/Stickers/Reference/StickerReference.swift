import Foundation

/// **La référence d'un sticker (#23141, #23147)** — `StickerRef` de `packages/shared/types/sticker-ref.ts` :
/// ce qu'un message, une scène ou une réaction transporte d'un sticker, jamais l'image, l'ADRESSE d'un item.
///
/// - `pack` : un item d'une VERSION publiée d'un pack, Meeshy ou tiers ;
/// - `user` : un sticker de la bibliothèque d'un compte, par son identifiant opaque ;
/// - `emoji` : un emoji dessiné par le système, par ses points de code ;
/// - `provider` : un média d'un fournisseur qui garde ses fichiers (KLIPY).
///
/// La lecture (`read`) COPIE champ par champ : une empreinte, une URL, un `customer_id` ou toute autre clé
/// reste dehors. Le décodage passe par elle, et l'encodage écrit la copie.
public enum StickerReference: Hashable, Sendable, Codable {
    case pack(PackStickerRef)
    case user(UserStickerRef)
    case emoji(EmojiStickerRef)
    case provider(ProviderMediaRef)

    /// La référence lue dans une valeur reçue (fil, base, charge déchiffrée), ou `nil`. `null` et `{}`
    /// valent absent pour `lang` et `slots` ; une entrée qui n'est pas un objet n'est pas une référence.
    public static func read(_ input: StickerJSONValue) -> StickerReference? {
        guard case .object(let fields) = input, case .string(let kind)? = fields["kind"] else { return nil }
        switch kind {
        case "pack": return PackStickerRef.read(fields).map(StickerReference.pack)
        case "user": return UserStickerRef.read(fields).map(StickerReference.user)
        case "emoji": return EmojiStickerRef.read(fields).map(StickerReference.emoji)
        case "provider": return ProviderMediaRef.read(fields).map(StickerReference.provider)
        default: return nil
        }
    }

    /// L'identité stable d'un ITEM, pour les favoris, les récents et la recherche : `<pack>/<clé>`,
    /// `user/<id>`, `emoji/<clé sans sélecteur de présentation>` ou `<fournisseur>/<média>/<slug>`. La
    /// version, la variante et les textes n'en font pas partie.
    public var identity: String {
        switch self {
        case .pack(let ref): "\(ref.pack)/\(ref.key)"
        case .user(let ref): "user/\(ref.id)"
        case .emoji(let ref): "emoji/\(ref.identityKey)"
        case .provider(let ref): "\(ref.provider.rawValue)/\(ref.media.rawValue)/\(ref.slug)"
        }
    }

    private enum Field: String, CodingKey {
        case kind, pack, rev, key, alt, lang, slots, id, provider, media, slug, title, width, height
    }

    public init(from decoder: any Decoder) throws {
        guard let ref = Self.read(try StickerJSONValue(from: decoder)) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath,
                                                    debugDescription: "ce n'est pas une référence de sticker"))
        }
        self = ref
    }

    public func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: Field.self)
        switch self {
        case .pack(let ref):
            try fields.encode("pack", forKey: .kind)
            try fields.encode(ref.pack, forKey: .pack)
            try fields.encode(ref.rev, forKey: .rev)
            try fields.encode(ref.key, forKey: .key)
            try fields.encode(ref.alt, forKey: .alt)
            try fields.encodeIfPresent(ref.lang, forKey: .lang)
            if !ref.slots.isEmpty { try fields.encode(ref.slots, forKey: .slots) }
        case .user(let ref):
            try fields.encode("user", forKey: .kind)
            try fields.encode(ref.id, forKey: .id)
            try fields.encode(ref.alt, forKey: .alt)
        case .emoji(let ref):
            try fields.encode("emoji", forKey: .kind)
            try fields.encode(ref.key, forKey: .key)
        case .provider(let ref):
            try fields.encode("provider", forKey: .kind)
            try fields.encode(ref.provider, forKey: .provider)
            try fields.encode(ref.media, forKey: .media)
            try fields.encode(ref.slug, forKey: .slug)
            try fields.encode(ref.title, forKey: .title)
            try fields.encode(ref.width, forKey: .width)
            try fields.encode(ref.height, forKey: .height)
        }
    }
}

/// Un item d'une version publiée d'un pack. `lang` : la variante que l'expéditeur a vue ; `slots` : les
/// textes de ses zones, vide quand il n'en remplit aucune.
public struct PackStickerRef: Hashable, Sendable {
    public let pack: String
    public let rev: Int
    public let key: String
    public let alt: String
    public let lang: String?
    public let slots: [String: String]

    private init(validPack pack: String, rev: Int, key: String, alt: String, lang: String?, slots: [String: String]) {
        self.pack = pack
        self.rev = rev
        self.key = key
        self.alt = alt
        self.lang = lang
        self.slots = slots
    }

    /// La référence d'un item, si la lecture l'accepte telle quelle.
    public init?(pack: String, rev: Int, key: String, alt: String, lang: String? = nil, slots: [String: String] = [:]) {
        var fields: [String: StickerJSONValue] = [
            "pack": .string(pack), "rev": .number(Double(rev)), "key": .string(key), "alt": .string(alt),
            "slots": .object(slots.mapValues(StickerJSONValue.string)),
        ]
        fields["lang"] = lang.map(StickerJSONValue.string)
        guard let ref = Self.read(fields) else { return nil }
        self = ref
    }

    static func read(_ fields: [String: StickerJSONValue]) -> PackStickerRef? {
        guard case .string(let pack)? = fields["pack"], isPackSlug(pack),
              let rev = fields["rev"]?.integer(in: 1...StickerRefLimits.maxRev),
              case .string(let key)? = fields["key"], StickerRefPattern.isItemKey(key),
              case .string(let alt)? = fields["alt"],
              StickerTextLaw.isFilledStickerText(alt, maxLength: StickerRefLimits.maxAltLength),
              case .some(let lang) = language(fields["lang"]),
              let slots = slots(fields["slots"])
        else { return nil }
        return PackStickerRef(validPack: pack, rev: rev, key: key, alt: alt, lang: lang, slots: slots)
    }

    private static func isPackSlug(_ slug: String) -> Bool {
        slug.utf16.count <= StickerRefLimits.maxPackSlugLength && StickerRefPattern.isSlug(slug)
            && !StickerRefLimits.referenceNamespaces.contains(slug)
    }

    /// `.some(nil)` : absente ou nulle ; `nil` : la langue ne se lit pas.
    private static func language(_ value: StickerJSONValue?) -> String?? {
        switch value {
        case nil, .null?: return .some(nil)
        case .string(let lang)? where StickerRefPattern.isLanguage(lang): return .some(lang)
        default: return nil
        }
    }

    /// Les textes se lisent clé par clé : au plus `maxSlots`, chacun sous un nom de zone et rempli.
    private static func slots(_ value: StickerJSONValue?) -> [String: String]? {
        switch value {
        case nil, .null?:
            return [:]
        case .object(let entries)? where entries.count <= StickerRefLimits.maxSlots:
            var slots: [String: String] = [:]
            for (name, text) in entries {
                guard StickerRefPattern.isSlotName(name), case .string(let shown) = text,
                      StickerTextLaw.isFilledStickerText(shown, maxLength: StickerRefLimits.maxSlotTextLength)
                else { return nil }
                slots[name] = shown
            }
            return slots
        default:
            return nil
        }
    }
}

/// Un sticker de la bibliothèque d'un compte (fait main, clavier, autre app).
public struct UserStickerRef: Hashable, Sendable {
    public let id: String
    public let alt: String

    private init(validID id: String, alt: String) {
        self.id = id
        self.alt = alt
    }

    public init?(id: String, alt: String) {
        guard let ref = Self.read(["id": .string(id), "alt": .string(alt)]) else { return nil }
        self = ref
    }

    static func read(_ fields: [String: StickerJSONValue]) -> UserStickerRef? {
        guard case .string(let id)? = fields["id"], StickerRefPattern.isLowerHex(id, count: StickerRefLimits.userIdLength),
              case .string(let alt)? = fields["alt"],
              StickerTextLaw.isFilledStickerText(alt, maxLength: StickerRefLimits.maxAltLength)
        else { return nil }
        return UserStickerRef(validID: id, alt: alt)
    }
}

/// Un emoji, dessiné par le système. Sa clé est la loi de `EmojiStickerRef.key(forGlyph:)`.
public struct EmojiStickerRef: Hashable, Sendable {
    public let key: String

    public init?(key: String) {
        guard Self.glyph(forKey: key) != nil else { return nil }
        self.key = key
    }

    public init?(glyph: String) {
        guard let key = Self.key(forGlyph: glyph) else { return nil }
        self.key = key
    }

    /// Le glyphe que la clé désigne.
    public var glyph: String { Self.glyph(forKey: key) ?? "" }

    static func read(_ fields: [String: StickerJSONValue]) -> EmojiStickerRef? {
        guard case .string(let key)? = fields["key"] else { return nil }
        return EmojiStickerRef(key: key)
    }
}

/// Les fournisseurs dont un média voyage par référence. Chacun est un nom réservé : il ouvre un espace
/// d'identité qu'aucun pack ne prend.
public enum StickerProvider: String, Hashable, Sendable, Codable, CaseIterable {
    case klipy
}

public enum StickerProviderMedia: String, Hashable, Sendable, Codable, CaseIterable {
    case gif
    case sticker
}

/// Un média d'un fournisseur qui garde ses fichiers : chaque destinataire le résout lui-même. Un panneau
/// le construit par `init(source:)`, qui normalise ce que sert le fournisseur au lieu de le perdre.
public struct ProviderMediaRef: Hashable, Sendable {
    public let provider: StickerProvider
    public let media: StickerProviderMedia
    public let slug: String
    public let title: String
    public let width: Int
    public let height: Int

    private init(validProvider provider: StickerProvider, media: StickerProviderMedia, slug: String, title: String,
                 width: Int, height: Int) {
        self.provider = provider
        self.media = media
        self.slug = slug
        self.title = title
        self.width = width
        self.height = height
    }

    static func read(_ fields: [String: StickerJSONValue]) -> ProviderMediaRef? {
        let edges = 1...StickerRefLimits.maxProviderEdge
        guard case .string(let providerName)? = fields["provider"], let provider = StickerProvider(rawValue: providerName),
              case .string(let mediaName)? = fields["media"], let media = StickerProviderMedia(rawValue: mediaName),
              case .string(let slug)? = fields["slug"], StickerRefPattern.isProviderSlug(slug),
              case .string(let title)? = fields["title"],
              StickerTextLaw.isStickerText(title, maxLength: StickerRefLimits.maxProviderTitleLength),
              let width = fields["width"]?.integer(in: edges), let height = fields["height"]?.integer(in: edges)
        else { return nil }
        return ProviderMediaRef(validProvider: provider, media: media, slug: slug, title: title, width: width, height: height)
    }
}
