import Foundation

// MARK: - AvatarRingDesign (#10632, spec §§ 5.2, 6)
//
// MIROIR de `packages/shared/types/avatar-ring-design.ts` : un contour d'avatar.
// Il se voit des AUTRES, donc ses couleurs sont FIXES (aucun rôle `accent`).
// Les traits d'ornement désignent leur couleur par l'INDEX dans `stroke.colors` (1 à 8,
// #10936) ; `none` ne trace aucun trait de base : l'ornement dessine tout.
// Ce sont des DONNÉES (hex, chemins, nombres) : rien de reçu n'est interprété.
// Dégradés et mouvements déclarés (#10932, `FrameDecor.swift`) : FACULTATIFS et
// tolérants — un contour de l'ancien format se lit sans eux, un mouvement inconnu
// est ignoré.

public enum RingStrokeStyle: String, Codable, Sendable, Hashable {
    case solid
    case double
    case dotted
    case dashed
    case gradient
    /// Aucun trait de base : l'ornement dessine tout (#10936).
    case none
}

public struct AvatarRingStroke: Codable, Hashable, Sendable {
    public let style: RingStrokeStyle
    /// Fraction du diamètre.
    public let width: Double
    public let colors: [String]

    /// `#RGB`, `#RRGGBB` ou `#RRGGBBAA`, dièse facultatif — rien d'autre ne se dessine.
    public static func isWellFormedHex(_ value: String) -> Bool {
        let digits = value.hasPrefix("#") ? value.dropFirst() : Substring(value)
        return [3, 6, 8].contains(digits.count) && digits.allSatisfy(\.isHexDigit)
    }
}

public struct AvatarRingOrnamentPath: Codable, Hashable, Sendable {
    public let d: String
    /// Index dans `AvatarRingStroke.colors`.
    public let color: Int
    public let opacity: Double
    public let width: Double?
    /// Index dans `AvatarRingDesign.gradients` ; `color` reste le repli.
    public let gradient: Int?
    /// Le groupe que les mouvements désignent.
    public let group: String?

    public init(d: String, color: Int, opacity: Double, width: Double? = nil, gradient: Int? = nil, group: String? = nil) {
        self.d = d
        self.color = color
        self.opacity = opacity
        self.width = width
        self.gradient = gradient
        self.group = group
    }
}

/// Les CALQUES ILLUSTRÉS d'un contour (#13960, miroir de `AvatarRingDecorSchema`) : un film `back`
/// DERRIÈRE l'avatar, un film `front` AU-DESSUS, chacun carré, centré sur l'avatar, de côté
/// `reach ×` la boîte du contour, posé par `fit(box:room:)` dans la place que l'hôte lui donne (#15157).
/// L'anneau fixe (`stroke` + `ornament`) reste l'image de repli, jamais dessinée SOUS un film affiché.
public struct AvatarRingDecor: Codable, Hashable, Sendable {
    /// Le débordement maximal : un film de côté 1,5 × la boîte du contour (`RING_DECOR_MAX_REACH`).
    public static let maxReach: Double = 1.5

    public let reach: Double
    public let back: PackAssetRef?
    public let front: PackAssetRef?

    private enum CodingKeys: String, CodingKey { case reach, back, front }

    public init?(reach: Double, back: PackAssetRef?, front: PackAssetRef?) {
        guard (1...Self.maxReach).contains(reach), back != nil || front != nil else { return nil }
        self.reach = reach
        self.back = back
        self.front = front
    }

    /// Fail-closed : hors bornes ou sans film, le calque ne se lit pas (le contour, lui, reste).
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let reach = try c.decode(Double.self, forKey: .reach)
        let back = (try? c.decodeIfPresent(PackAssetRef.self, forKey: .back)) ?? nil
        let front = (try? c.decodeIfPresent(PackAssetRef.self, forKey: .front)) ?? nil
        guard let decor = AvatarRingDecor(reach: reach, back: back, front: front) else {
            throw DecodingError.dataCorruptedError(forKey: .reach, in: c, debugDescription: "calque illustré hors bornes ou sans film")
        }
        self = decor
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(reach, forKey: .reach)
        try c.encodeIfPresent(back, forKey: .back)
        try c.encodeIfPresent(front, forKey: .front)
    }

    /// Miroir de `ringDecorFit` (#15157) : le film ne peint jamais hors de la boîte de l'anneau seul,
    /// sauf la place `room` que l'hôte déclare libre de chaque côté ; quand il demande plus, l'avatar,
    /// son contour et ses films se réduisent ENSEMBLE de `scale`. Le cadre se pose ENTIER à toutes
    /// les tailles (#16114) : liste, bulle, mini-avatar comme profil.
    public func fit(box: Double, room: Double = 0) -> AvatarRingDecorFit {
        let need = box * reach
        let side = min(need, box + 2 * max(0, room))
        return AvatarRingDecorFit(scale: side / need, side: side, offset: (box - side) / 2)
    }
}

/// Où se pose un cadre illustré dans sa boîte (#15157) : l'échelle commune de l'avatar et de ses
/// films, le côté du film et son décalage depuis le coin de la boîte.
public struct AvatarRingDecorFit: Hashable, Sendable {
    public let scale: Double
    public let side: Double
    public let offset: Double
}

public struct AvatarRingDesign: Codable, Hashable, Sendable, Identifiable {
    /// Le rayon du cercle de l'avatar dans le viewBox 0 0 100 100.
    public static let avatarRadius: Double = 42
    /// La palette d'un contour : huit couleurs au plus, comme un cadre de bannière (#10936, `RING_MAX_COLORS`).
    public static let maxColors = 8

    public let key: String
    public let stroke: AvatarRingStroke
    public let ornament: [AvatarRingOrnamentPath]
    /// Couche animée facultative (D6, #10638), jouée au-dessus du contour ; illisible ⇒ ignorée.
    public let lottie: PackAssetRef?
    /// Les dégradés que les traits désignent par index ; un dégradé illisible garde sa place (`nil`).
    public let gradients: [FrameGradient?]
    /// Les mouvements déclarés (#10932) ; un mouvement inconnu ou hors bornes est ignoré.
    public let motion: [FrameMotion]
    /// Les calques illustrés (#13960) ; illisibles ⇒ ignorés, l'anneau fixe reste.
    public let decor: AvatarRingDecor?

    public var id: String { key }

    private enum CodingKeys: String, CodingKey { case key, stroke, ornament, lottie, gradients, motion, decor }
    private enum OrnamentKeys: String, CodingKey { case paths }

    public init(key: String, stroke: AvatarRingStroke, ornament: [AvatarRingOrnamentPath] = [], lottie: PackAssetRef? = nil,
                gradients: [FrameGradient?] = [], motion: [FrameMotion] = [], decor: AvatarRingDecor? = nil) {
        self.key = key
        self.stroke = stroke
        self.ornament = ornament
        self.lottie = lottie
        self.gradients = gradients
        self.motion = motion
        self.decor = decor
    }

    /// Fail-closed : un contour sans couleur, ou dont un trait désigne une couleur absente, ne se lit pas.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        stroke = try c.decode(AvatarRingStroke.self, forKey: .stroke)
        guard (1...Self.maxColors).contains(stroke.colors.count) else {
            throw DecodingError.dataCorruptedError(forKey: .stroke, in: c, debugDescription: "un contour porte de 1 à 8 couleurs")
        }
        // Données d'un pack, parfois d'un vendeur tiers : une couleur illisible ferait planter le dessin.
        guard stroke.colors.allSatisfy(AvatarRingStroke.isWellFormedHex) else {
            throw DecodingError.dataCorruptedError(forKey: .stroke, in: c, debugDescription: "une couleur n'est pas un hexadécimal")
        }
        let nested = try? c.nestedContainer(keyedBy: OrnamentKeys.self, forKey: .ornament)
        ornament = try nested?.decode([AvatarRingOrnamentPath].self, forKey: .paths) ?? []
        lottie = (try? c.decodeIfPresent(PackAssetRef.self, forKey: .lottie)) ?? nil
        gradients = FrameGradient.list(from: c, forKey: .gradients, colorCount: stroke.colors.count)
        motion = FrameMotion.list(from: c, forKey: .motion)
        decor = (try? c.decodeIfPresent(AvatarRingDecor.self, forKey: .decor)) ?? nil
        guard ornament.allSatisfy({ $0.color >= 0 && $0.color < stroke.colors.count }) else {
            throw DecodingError.dataCorruptedError(forKey: .ornament, in: c, debugDescription: "un trait désigne une couleur absente")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(stroke, forKey: .stroke)
        if !ornament.isEmpty {
            var nested = c.nestedContainer(keyedBy: OrnamentKeys.self, forKey: .ornament)
            try nested.encode(ornament, forKey: .paths)
        }
        try c.encodeIfPresent(lottie, forKey: .lottie)
        // Un dégradé illisible ne se réencode pas : compacter décalerait les index des traits.
        let readable = gradients.compactMap { $0 }
        if !readable.isEmpty, readable.count == gradients.count { try c.encode(readable, forKey: .gradients) }
        if !motion.isEmpty { try c.encode(motion, forKey: .motion) }
        try c.encodeIfPresent(decor, forKey: .decor)
    }
}

public struct AvatarRingPack: Decodable, Sendable, Hashable, Identifiable {
    public let slug: String
    public let order: Int
    public let installedByDefault: Bool
    public let removable: Bool
    public let rings: [AvatarRingDesign]

    public var id: String { slug }

    private enum CodingKeys: String, CodingKey { case slug, order, installedByDefault, removable, rings }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slug = try c.decode(String.self, forKey: .slug)
        order = try c.decodeIfPresent(Int.self, forKey: .order) ?? 0
        installedByDefault = try c.decodeIfPresent(Bool.self, forKey: .installedByDefault) ?? false
        removable = try c.decodeIfPresent(Bool.self, forKey: .removable) ?? true
        rings = try c.decode([LossyBox<AvatarRingDesign>].self, forKey: .rings).compactMap(\.value)
    }

    public init(slug: String, order: Int = 0, installedByDefault: Bool = false, removable: Bool = true, rings: [AvatarRingDesign]) {
        self.slug = slug
        self.order = order
        self.installedByDefault = installedByDefault
        self.removable = removable
        self.rings = rings
    }
}

/// Les contours `builtin` : la copie embarquée du catalogue (`AppearanceCatalogData`), lisible hors réseau.
public struct AvatarRingCatalog: Sendable {
    public let packs: [AvatarRingPack]
    private let names: [String: [String: String]]

    public static let empty = AvatarRingCatalog(packs: [], names: [:])

    public static let shared: AvatarRingCatalog = (try? decode(Data(AppearanceCatalogData.json.utf8))) ?? .empty

    /// Décode le catalogue hors du fil principal, avant que la première ligne de la liste ne lise un contour (#24180).
    /// Mesuré sur iPhone 18 Pro Max en Release : son décodage tombait sinon dans l'image gelée qui pose la liste.
    /// L'initialisation d'un `static let` est atomique : un lecteur qui arrive pendant le décodage l'attend.
    public static func prewarm() {
        DispatchQueue.global(qos: .userInitiated).async { _ = AvatarRingCatalog.shared }
    }

    static func decode(_ data: Data) throws -> AvatarRingCatalog {
        struct Raw: Decodable {
            struct Text: Decodable {
                let rings: [String: String]?
                let packs: [String: PackText]?
                struct PackText: Decodable { let name: String }
            }
            let rings: [AvatarRingPack]
            let strings: [String: Text]?
        }
        let raw = try JSONDecoder().decode(Raw.self, from: data)
        var names: [String: [String: String]] = [:]
        for (language, text) in raw.strings ?? [:] {
            var table = text.rings ?? [:]
            for (slug, pack) in text.packs ?? [:] { table["pack:" + slug] = pack.name }
            names[language] = table
        }
        return AvatarRingCatalog(packs: raw.rings.sorted { $0.order < $1.order }, names: names)
    }

    private init(packs: [AvatarRingPack], names: [String: [String: String]]) {
        self.packs = packs
        self.names = names
    }

    public func ring(pack: String, item: String) -> AvatarRingDesign? {
        packs.first { $0.slug == pack }?.rings.first { $0.key == item }
    }

    /// Langue demandée, puis français (la source), puis rien.
    public func ringName(_ key: String, language: String) -> String? {
        localized(key, language: language)
    }

    public func packName(_ slug: String, language: String) -> String? {
        localized("pack:" + slug, language: language)
    }

    private func localized(_ key: String, language: String) -> String? {
        let code = String(language.prefix(2)).lowercased()
        return names[code]?[key] ?? names["fr"]?[key]
    }
}
