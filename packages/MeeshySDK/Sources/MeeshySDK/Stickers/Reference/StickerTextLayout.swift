import Foundation

/// Une boîte sur la toile de 512 pixels d'un sticker.
public struct StickerTextBox: Codable, Hashable, Sendable {
    public let x: Int
    public let y: Int
    public let width: Int
    public let height: Int

    public init(x: Int, y: Int, width: Int, height: Int) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public enum StickerTextWeight: String, Codable, Hashable, Sendable, CaseIterable {
    case regular
    case bold
    case black

    /// Le facteur qu'applique le poids à une largeur : la loi multiplie par lui EN DERNIER.
    public var factor: Double {
        switch self {
        case .regular: 1
        case .bold: 1.06
        case .black: 1.1
        }
    }
}

public enum StickerTextAlign: String, Codable, Hashable, Sendable, CaseIterable {
    case start
    case center
    case end
}

public enum StickerTextDirection: String, Codable, Hashable, Sendable, CaseIterable {
    case ltr
    case rtl
}

/// Ce que la mise en page lit d'une zone : sa boîte, ses lignes, ses tailles et son poids.
public protocol StickerTextFrame: Sendable {
    var box: StickerTextBox { get }
    var maxLines: Int { get }
    var minFontSize: Int { get }
    var maxFontSize: Int { get }
    var weight: StickerTextWeight { get }
    /// La police de la zone, un identifiant de `StickerZoneFonts.table` (#23530) : inconnue, elle vaut absente.
    var font: String? { get }
}

public extension StickerTextFrame {
    var font: String? { nil }
}

/// Ce que la lecture d'une référence lit d'une zone : sa clé, et la longueur qu'elle admet en unités UTF-16.
public protocol StickerSlotLength: Sendable {
    var slot: String { get }
    var maxLength: Int { get }
}

/// Ce qu'un item dit d'une zone qu'une référence remplit : sa clé, sa longueur et sa mise en page.
public typealias StickerSlotZone = StickerSlotLength & StickerTextFrame

/// Une zone d'item, et le texte qu'elle montre quand l'expéditeur ne la remplit pas.
public protocol StickerTextItemZone: StickerSlotLength, StickerTextFrame {
    var defaultText: String { get }
}

/// **La mise en page d'une zone de texte (#23141, #23144)** — `layoutStickerText` et `fitStickerText` de
/// `packages/shared/types/sticker-pack.ts`, que le web et Android rejouent sur les mêmes vecteurs
/// (`fixtures/sticker-text-layout/`, dont le README écrit la définition). Les lignes restent dans l'ordre
/// logique ; le rendu les pose dans le sens du texte ENTIER.
public struct StickerTextLayout: Codable, Hashable, Sendable {
    public let fontSize: Int
    public let lines: [String]
    /// Vrai quand le texte a dû être raccourci pour tenir.
    public let truncated: Bool
    public let direction: StickerTextDirection

    public init(fontSize: Int, lines: [String], truncated: Bool, direction: StickerTextDirection) {
        self.fontSize = fontSize
        self.lines = lines
        self.truncated = truncated
        self.direction = direction
    }
}

/// **Les mesures de la loi** : un glyphe est un POINT DE CODE, une grappe se lit dans la catégorie M et des
/// tables fixes (jamais dans la segmentation de la plateforme), les espaces sont le `\s` de JavaScript, et
/// le sens se lit dans la catégorie générale L, jamais dans la classe bidi ni dans `Character.isLetter`.
public enum StickerTextMetrics {

    /// Interligne, en multiple de la taille de police.
    public static let lineHeight = 1.2
    public static let ellipsis = "\u{2026}"

    static let fullWidthFrom: UInt32 = 0x2E80
    static let narrow: Set<UInt32> = Set("il.,:;|!'\u{2019}\u{0131}".unicodeScalars.map(\.value))
    static let wide: Set<UInt32> = Set("MWmw@%&".unicodeScalars.map(\.value))
    static let spaceAdvance = 0.34

    /// Les espaces et fins de ligne d'ECMAScript (`\s`, `String.prototype.trim`).
    static let spaces: Set<UInt32> = [
        0x0009, 0x000A, 0x000B, 0x000C, 0x000D, 0x0020, 0x00A0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003,
        0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF,
    ]

    /// Ce qui prolonge la grappe en cours sans être de catégorie M.
    static let clusterExtenders: [ClosedRange<UInt32>] = [
        0x0E33...0x0E33, 0x0EB3...0x0EB3, 0x1160...0x11FF, 0x200C...0x200D, 0xD7B0...0xD7FF,
        0xFF9E...0xFF9F, 0x1F3FB...0x1F3FF, 0xE0020...0xE007F,
    ]

    /// Ce qui lie à sa grappe le glyphe qui le suit.
    static let clusterJoiners: [ClosedRange<UInt32>] = [
        0x0600...0x0605, 0x06DD...0x06DD, 0x070F...0x070F, 0x0890...0x0891, 0x08E2...0x08E2,
        0x094D...0x094D, 0x09CD...0x09CD, 0x0ACD...0x0ACD, 0x0B4D...0x0B4D, 0x0C4D...0x0C4D,
        0x0D4D...0x0D4E, 0x1100...0x115F, 0x200D...0x200D, 0xA960...0xA97F, 0x110BD...0x110BD,
        0x110CD...0x110CD, 0x111C2...0x111C3, 0x113D1...0x113D1, 0x1193F...0x1193F, 0x11941...0x11941,
        0x11A3A...0x11A3A, 0x11A84...0x11A89, 0x11D46...0x11D46, 0x11F02...0x11F02,
    ]

    /// Les écritures qui ne séparent pas leurs mots par des espaces : un mot se coupe librement entre deux
    /// grappes qui commencent chacune par l'un de ces glyphes.
    static let ideographic: [ClosedRange<UInt32>] = [
        0x2E80...0x2FDF, 0x3040...0x30FF, 0x3400...0x4DBF, 0x4E00...0x9FFF, 0xF900...0xFAFF,
        0xFF66...0xFF9F, 0x1F1E6...0x1FAFF, 0x20000...0x3FFFF,
    ]

    /// Les écritures de droite à gauche : une LETTRE qui y tombe va de droite à gauche.
    static let rtlRanges: [ClosedRange<UInt32>] = [
        0x0590...0x08FF, 0xFB1D...0xFDFF, 0xFE70...0xFEFF, 0x10800...0x10FFF, 0x1E800...0x1EFFF,
    ]

    static let ltrMarks: Set<UInt32> = [0x200E]
    static let rtlMarks: Set<UInt32> = [0x061C, 0x200F]
    static let isolateOpeners: Set<UInt32> = [0x2066, 0x2067, 0x2068]
    static let isolateCloser: UInt32 = 0x2069

    private static let regionalIndicators: ClosedRange<UInt32> = 0x1F1E6...0x1F1FF

    /// Les classes d'une police de zone, que les vecteurs écrivent (`zoneFontWide`, `zoneFontCapitals`…).
    static let zoneFontWide: Set<UInt32> = wide.union([0xC6, 0xE6, 0xDF])
    static let zoneFontCapitals: [ClosedRange<UInt32>] = [0x41...0x5A, 0xC0...0xD6, 0xD8...0xDE]
    static let zoneFontSmalls: [ClosedRange<UInt32>] = [0x30...0x39, 0x61...0x7A, 0xDF...0xF6, 0xF8...0xFF]
    static let zoneFontSymbols: [ClosedRange<UInt32>] = [0x21...0x2F, 0x3A...0x40, 0x5B...0x60, 0x7B...0x7E]

    /// La classe d'un glyphe dans une police de zone, dans cet ordre ; `nil` : la police ne le mesure pas.
    public static func zoneGlyphClass(of glyph: Unicode.Scalar) -> StickerZoneGlyphClass? {
        let code = glyph.value
        if code == 0x20 { return .space }
        if narrow.contains(code) { return .narrow }
        if zoneFontWide.contains(code) { return .wide }
        if zoneFontCapitals.contains(where: { $0.contains(code) }) { return .capital }
        if zoneFontSmalls.contains(where: { $0.contains(code) }) { return .small }
        return zoneFontSymbols.contains(where: { $0.contains(code) }) ? .symbol : nil
    }

    /// La police d'une zone, si le lecteur la connaît.
    public static func zoneFont(_ font: String?) -> StickerZoneFont? {
        font.flatMap { StickerZoneFonts.table[$0] }
    }

    /// La chasse d'un glyphe dans la police d'une zone : celle de sa classe, ou celle de la loi.
    public static func advance(of glyph: Unicode.Scalar, in font: String?) -> Double {
        guard let known = zoneFont(font), let glyphClass = zoneGlyphClass(of: glyph) else { return advance(of: glyph) }
        return known.advances.advance(of: glyphClass)
    }

    /// Le facteur du poids : 1 dans une police connue, dont les chasses sont mesurées à sa graisse.
    static func widthFactor(weight: StickerTextWeight, font: String?) -> Double {
        zoneFont(font) == nil ? weight.factor : 1
    }

    /// La chasse COMPTÉE d'un glyphe, en fraction de la taille de police. Les règles se lisent dans cet ordre.
    public static func advance(of glyph: Unicode.Scalar) -> Double {
        let code = glyph.value
        if code == 0x20 { return spaceAdvance }
        if narrow.contains(code) { return 0.36 }
        if wide.contains(code) { return 0.98 }
        if code >= fullWidthFrom { return 1.12 }
        if (0x41...0x5A).contains(code) { return 0.78 }
        return 0.64
    }

    /// Les grappes d'un texte, dans l'ordre : la mise en page ne coupe jamais dans une grappe.
    public static func clusters(of text: String) -> [String] {
        let glyphs = Array(text.unicodeScalars)
        return pieces(of: glyphs, at: clusterStarts(glyphs))
    }

    /// Le sens d'un texte : le premier caractère qui DÉCIDE, hors d'un isolat, le donne. Décident une lettre
    /// (catégorie générale L) et les marques de direction ; rien ne décide : de gauche à droite.
    public static func direction(of text: String) -> StickerTextDirection {
        var isolates = 0
        for glyph in text.unicodeScalars {
            let code = glyph.value
            if isolateOpeners.contains(code) {
                isolates += 1
            } else if code == isolateCloser {
                isolates = max(0, isolates - 1)
            } else if isolates > 0 {
                continue
            } else if ltrMarks.contains(code) {
                return .ltr
            } else if rtlMarks.contains(code) {
                return .rtl
            } else if isLetter(glyph) {
                return StickerTextLaw.contains(rtlRanges, code) ? .rtl : .ltr
            }
        }
        return .ltr
    }

    /// Où commence chaque grappe : le premier glyphe en commence une, et chaque suivant prolonge la grappe
    /// en cours s'il est de catégorie M, s'il est un prolongateur, si celui qui le précède est un liant, ou
    /// s'il complète la paire d'indicateurs régionaux d'un drapeau.
    static func clusterStarts(_ glyphs: [Unicode.Scalar]) -> [Int] {
        var starts: [Int] = []
        var regional = 0
        for (index, glyph) in glyphs.enumerated() {
            let code = glyph.value
            let continues = index > 0
                && (isMark(glyph) || StickerTextLaw.contains(clusterExtenders, code)
                    || StickerTextLaw.contains(clusterJoiners, glyphs[index - 1].value)
                    || (regionalIndicators.contains(code) && regional % 2 == 1))
            if !continues { starts.append(index) }
            regional = regionalIndicators.contains(code) ? regional + 1 : 0
        }
        return starts
    }

    /// Parmi les débuts de grappes d'un mot, ceux où il se coupe au tour des mots entiers : le premier, et
    /// chacun qui sépare deux grappes idéographiques.
    static func segmentStarts(_ glyphs: [Unicode.Scalar], clusters: [Int]) -> [Int] {
        let ideographic = clusters.map { StickerTextLaw.contains(Self.ideographic, glyphs[$0].value) }
        return clusters.indices.filter { $0 == 0 || (ideographic[$0 - 1] && ideographic[$0]) }.map { clusters[$0] }
    }

    static func pieces(of glyphs: [Unicode.Scalar], at starts: [Int]) -> [String] {
        starts.indices.map { index in
            let end = index + 1 < starts.count ? starts[index + 1] : glyphs.count
            return text(glyphs[starts[index]..<end])
        }
    }

    static func text<Glyphs: Sequence>(_ glyphs: Glyphs) -> String where Glyphs.Element == Unicode.Scalar {
        var view = String.UnicodeScalarView()
        view.append(contentsOf: glyphs)
        return String(view)
    }

    static func isSpace(_ glyph: Unicode.Scalar) -> Bool {
        spaces.contains(glyph.value)
    }

    private static func isMark(_ glyph: Unicode.Scalar) -> Bool {
        switch glyph.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark: true
        default: false
        }
    }

    private static func isLetter(_ glyph: Unicode.Scalar) -> Bool {
        switch glyph.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: true
        default: false
        }
    }
}

/// Les classes de glyphe qu'une police de zone mesure (#23530).
public enum StickerZoneGlyphClass: String, CaseIterable, Sendable {
    case space, narrow, wide, capital, small, symbol
}

public extension StickerZoneFontAdvances {
    func advance(of glyphClass: StickerZoneGlyphClass) -> Double {
        switch glyphClass {
        case .space: space
        case .narrow: narrow
        case .wide: wide
        case .capital: capital
        case .small: small
        case .symbol: symbol
        }
    }
}
