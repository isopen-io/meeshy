import Foundation

// MARK: - Les formes d'un lien et d'une mention posés sur la scène (#26804, #26805)

/// **L'ordre des formes d'un lien, au double toucher.** Miroir de
/// `SCENE_LINK_STYLES` et `nextSceneLinkStyle`
/// (`packages/shared/utils/scene-sticker-style.ts`), mêmes vecteurs
/// (`fixtures/scene-sticker/scene-sticker.vectors.json`) : le même geste donne
/// la même forme sur les trois clients.
///
/// Changer de forme, c'est changer de GABARIT : l'adresse, la place et
/// l'échelle ne bougent pas.
public enum SceneLinkStyle {

    public static let ordered: [String] = [
        StickerTemplateCatalog.ID.linkCard,
        StickerTemplateCatalog.ID.linkPill,
        StickerTemplateCatalog.ID.linkButton,
        StickerTemplateCatalog.ID.linkOutline,
        StickerTemplateCatalog.ID.linkDark,
        StickerTemplateCatalog.ID.linkNote,
    ]

    /// La forme suivante ; une forme inconnue revient à la première.
    public static func next(after templateId: String) -> String {
        guard let index = ordered.firstIndex(of: templateId) else { return ordered[0] }
        return ordered[(index + 1) % ordered.count]
    }
}

// MARK: - Un texte tapé qui est un lien

/// Un lien reconnu dans un texte : l'adresse à ouvrir, l'hôte à lire.
public struct SceneTypedLink: Equatable, Sendable {
    public let url: URL
    public let host: String
}

extension SceneLink {

    /// **Le texte ENTIER est-il un lien ?** `nil` sinon : une phrase qui en
    /// contient un reste une phrase. Miroir de `sceneLinkFromText`.
    ///
    /// Distinct de `typed(_:)`, qui lit le champ « Lien » de la feuille : là,
    /// l'auteur a DIT qu'il écrivait une adresse, et « meeshy » y devient
    /// `https://meeshy`. Ici il écrit un texte, et le doute lui laisse son texte.
    public static func recognized(in text: String) -> SceneTypedLink? {
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty, typed.count <= maxLength else { return nil }
        let lowered = typed.lowercased()
        let explicit = lowered.hasPrefix("https://") || lowered.hasPrefix("http://")
        guard explicit || isBareAddress(lowered),
              let url = safeURL(explicit ? typed : "https://" + typed) else { return nil }
        return SceneTypedLink(url: url, host: displayHost(of: url))
    }

    /// Un domaine sans schéma : des étiquettes `[a-z0-9-]`, une extension de la
    /// liste (ou `www.` devant), un port et un chemin facultatifs.
    private static func isBareAddress(_ lowered: String) -> Bool {
        let hostAndPort = lowered.prefix { !"/?#".contains($0) }
        let parts = hostAndPort.split(separator: ":", omittingEmptySubsequences: false)
        guard let host = parts.first, parts.count <= 2, parts.dropFirst().allSatisfy(isPort) else { return false }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count >= 2, labels.dropLast().allSatisfy(isLabel), let tld = labels.last,
              tld.utf8.count >= 2, tld.utf8.allSatisfy(isLetter) else { return false }
        return (labels[0] == "www" && labels.count >= 3) || bareTLDs.contains(String(tld))
    }

    private static func isLetter(_ byte: UInt8) -> Bool { (0x61...0x7A).contains(byte) }
    private static func isDigit(_ byte: UInt8) -> Bool { (0x30...0x39).contains(byte) }

    private static func isPort(_ text: Substring) -> Bool {
        (1...5).contains(text.utf8.count) && text.utf8.allSatisfy(isDigit)
    }

    private static func isLabel(_ text: Substring) -> Bool {
        guard let first = text.utf8.first, let last = text.utf8.last, first != 0x2D, last != 0x2D else { return false }
        return text.utf8.allSatisfy { isLetter($0) || isDigit($0) || $0 == 0x2D }
    }

    /// Miroir de `SCENE_LINK_BARE_TLDS`. `md` en est absent : « readme.md » est
    /// un fichier avant d'être un site.
    static let bareTLDs: Set<String> = Set(
        """
        com net org edu gov int io me ai app dev co tv fm gg xyz info biz shop store blog site online tech cloud live \
        news world life studio design art music video photo page link click space fun club social network media agency \
        africa paris eu fr be ch lu mc ca us uk ie de at es pt it nl dk se no fi is pl cz sk hu ro bg gr tr ru ua \
        cm ci sn ma dz tn ng gh ke za cd cg ga bj tg ml bf ne rw eg sa ae il in cn jp kr id th vn my sg hk tw ph \
        au nz mx br ar cl pe uy ve ec cu do ht re gp mq gf nc pf mu mg
        """.split(separator: " ").map(String.init)
    )
}

// MARK: - Les variantes d'une mention

/// Les attributs de texte qu'une variante fixe ; `nil` : l'attribut est absent.
/// Tous les lecteurs savent déjà les peindre : un ancien client montre la
/// variante telle quelle. Pas de fond « verre », que le web ne peint pas.
public struct SceneMentionLook: Equatable, Sendable {
    public let textStyle: String?
    public let textColor: String?
    public let backgroundHex: String?
    public let frameShape: String?
    public let frameBorderWidth: Double?
    public let frameBorderColor: String?
    public let textEffect: String?

    public init(textStyle: String?, textColor: String?, backgroundHex: String?, frameShape: String?,
                frameBorderWidth: Double? = nil, frameBorderColor: String? = nil, textEffect: String? = nil) {
        self.textStyle = textStyle
        self.textColor = textColor
        self.backgroundHex = backgroundHex
        self.frameShape = frameShape
        self.frameBorderWidth = frameBorderWidth
        self.frameBorderColor = frameBorderColor
        self.textEffect = textEffect
    }

    /// Ce que l'œil distingue : une absence et sa valeur par défaut se lisent pareil.
    fileprivate var key: [String] {
        let width = frameBorderWidth ?? 0
        return [
            textStyle ?? "",
            Self.hexKey(textColor),
            Self.hexKey(backgroundHex),
            frameShape ?? "rounded",
            width > 0 ? "\(width):" + Self.hexKey(frameBorderColor ?? "FFFFFF") : "",
            textEffect == "none" ? "" : (textEffect ?? ""),
        ]
    }

    private static func hexKey(_ hex: String?) -> String {
        guard let hex else { return "" }
        return (hex.hasPrefix("#") ? String(hex.dropFirst()) : hex).uppercased()
    }
}

/// **Les variantes d'une mention, au double toucher** — miroir de
/// `SCENE_MENTION_VARIANTS`, mêmes vecteurs. `brand` est l'apparence d'avant.
public struct SceneMentionVariant: Equatable, Sendable, Identifiable {
    public let id: String
    public let look: SceneMentionLook

    public static let ordered: [SceneMentionVariant] = [
        SceneMentionVariant(id: "brand", look: SceneMentionLook(
            textStyle: "bold", textColor: "FFFFFF", backgroundHex: "6366F1", frameShape: "rounded")),
        SceneMentionVariant(id: "light", look: SceneMentionLook(
            textStyle: "bold", textColor: "4338CA", backgroundHex: "FFFFFF", frameShape: "pill")),
        SceneMentionVariant(id: "dark", look: SceneMentionLook(
            textStyle: "bold", textColor: "FFFFFF", backgroundHex: "111827", frameShape: "pill")),
        SceneMentionVariant(id: "outline", look: SceneMentionLook(
            textStyle: "bold", textColor: "FFFFFF", backgroundHex: nil, frameShape: "pill",
            frameBorderWidth: 4, frameBorderColor: "FFFFFF")),
        SceneMentionVariant(id: "neon", look: SceneMentionLook(
            textStyle: "neon", textColor: "FFFFFF", backgroundHex: nil, frameShape: "rounded", textEffect: "neonPink")),
        SceneMentionVariant(id: "note", look: SceneMentionLook(
            textStyle: "note", textColor: "1F2937", backgroundHex: "FBBF24", frameShape: "rectangle")),
    ]

    /// La variante que porte cette apparence ; `nil` : l'auteur l'a retouchée.
    public static func of(_ look: SceneMentionLook) -> SceneMentionVariant? {
        ordered.first { $0.look.key == look.key }
    }

    /// La variante suivante ; une apparence retouchée revient à la première.
    public static func next(after look: SceneMentionLook) -> SceneMentionVariant {
        guard let index = ordered.firstIndex(where: { $0.look.key == look.key }) else { return ordered[0] }
        return ordered[(index + 1) % ordered.count]
    }
}

extension StoryTextObject {

    /// Cet objet est-il la mention d'une personne, et non une phrase ?
    public var isMentionBadge: Bool { !(referenceUserId ?? "").isEmpty }

    /// L'apparence que la loi des variantes compare.
    public var mentionLook: SceneMentionLook {
        SceneMentionLook(textStyle: textStyle, textColor: textColor, backgroundHex: mentionBackgroundHex,
                         frameShape: frameShape, frameBorderWidth: frameBorderWidth,
                         frameBorderColor: frameBorderColor, textEffect: textEffect)
    }

    private var mentionBackgroundHex: String? {
        switch resolvedBackgroundStyle {
        case .solid(let hex): return hex
        case .glass: return "GLASS"
        case .none: return nil
        }
    }

    /// Pose une variante : ce qu'elle fixe change, ce qu'elle tait s'efface ;
    /// la place, l'échelle et la personne restent.
    public mutating func applyMentionLook(_ look: SceneMentionLook) {
        textStyle = look.textStyle
        textColor = look.textColor
        textBg = nil
        if let hex = look.backgroundHex {
            backgroundStyle = StoryTextBackgroundStyle.solid(hex: hex)
        } else {
            backgroundStyle = StoryTextBackgroundStyle.none
        }
        frameShape = look.frameShape
        frameBorderWidth = look.frameBorderWidth
        frameBorderColor = look.frameBorderColor
        textEffect = look.textEffect
    }
}

// MARK: - Changer de forme, sur la scène

extension StoryEffects {

    /// Cet objet a-t-il d'autres formes ? Un lien posé et une mention, oui ;
    /// un objet verrouillé (le badge d'une republication), jamais.
    public func hasStyles(id: String) -> Bool {
        if let sticker = (stickerObjects ?? []).first(where: { $0.id == id }) {
            return SceneLink.url(of: sticker) != nil
        }
        return textObjects.contains { $0.id == id && $0.isLocked != true && $0.isMentionBadge }
    }

    /// Donne à l'objet sa forme suivante. `false` : il n'en a qu'une, rien n'a
    /// bougé — le geste garde alors son sens d'avant.
    public mutating func applyNextStyle(id: String) -> Bool {
        guard hasStyles(id: id) else { return false }
        var stickers = stickerObjects ?? []
        if let index = stickers.firstIndex(where: { $0.id == id }) {
            stickers[index].templateId = SceneLinkStyle.next(after: stickers[index].templateId)
            stickerObjects = stickers
            return true
        }
        guard let index = textObjects.firstIndex(where: { $0.id == id }) else { return false }
        let next = SceneMentionVariant.next(after: textObjects[index].mentionLook)
        textObjects[index].applyMentionLook(next.look)
        return true
    }
}
