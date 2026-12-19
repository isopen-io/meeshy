import Foundation

/// **La graine du visuel Imager d'une publication sans média** (#21166, #21165) — miroir Swift de
/// `publicationVisualSeed` (`packages/shared/utils/publication-visual-seed.ts`), loi de la planche
/// `docs/product/planche-carte-publication-en-conversation.html` § 5. Aléatoire mais STABLE : tirée de
/// l'identifiant seul, ni une modification ni une traduction du texte ne la change.
///
/// `h` = FNV-1a 32 bits NON SIGNÉ sur les unités de code UTF-16 de l'identifiant ; palette `h mod 14`,
/// typographie `(h >> 4) mod 8`, inclinaison `(h >> 8) mod 3`, alignement `(h >> 11) mod 2`,
/// motif `(h >> 13) mod 5`. Aucun format : la hauteur de la bulle ne dépend pas de l'identifiant.
/// Rejoue `packages/shared/fixtures/publication-visual-seed.vectors.json`.
public struct PublicationVisualSeed: Equatable, Hashable, Sendable {

    /// L'inclinaison du bloc de texte : droite, −3°, +3°.
    public enum Tilt: String, CaseIterable, Sendable {
        case none, left, right

        public var degrees: Double {
            switch self {
            case .none: return 0
            case .left: return -3
            case .right: return 3
            }
        }
    }

    /// Le bloc de texte posé à gauche ou centré.
    public enum Alignment: String, CaseIterable, Sendable {
        case start, center
    }

    /// Le décor : aucun, un filet d'accent, de grands guillemets, un panneau translucide, un cadre d'accent.
    public enum Motif: String, CaseIterable, Sendable {
        case silence, filet, guillemets, panneau, cadre
    }

    public let palette: MessageCardPaletteID
    public let paletteIndex: Int
    public let typeface: MessageCardTypefaceID
    public let tilt: Tilt
    public let alignment: Alignment
    public let motif: Motif

    public init(publicationId: String) {
        let h = Self.fnv1a32(publicationId)
        let palettes = MessageCardPaletteID.allCases
        let index = Int(h % UInt32(palettes.count))
        palette = palettes[index]
        paletteIndex = index
        typeface = Self.pick(MessageCardTypefaceID.allCases, h >> 4)
        tilt = Self.pick(Tilt.allCases, h >> 8)
        alignment = Self.pick(Alignment.allCases, h >> 11)
        motif = Self.pick(Motif.allCases, h >> 13)
    }

    private static let offsetBasis: UInt32 = 0x811C_9DC5
    private static let prime: UInt32 = 0x0100_0193

    /// FNV-1a 32 bits sur les unités de code UTF-16 — celles que lit `charCodeAt` côté TS.
    public static func fnv1a32(_ value: String) -> UInt32 {
        value.utf16.reduce(offsetBasis) { acc, unit in (acc ^ UInt32(unit)) &* prime }
    }

    private static func pick<C: Collection>(_ catalog: C, _ slice: UInt32) -> C.Element where C.Index == Int {
        catalog[catalog.startIndex + Int(slice % UInt32(catalog.count))]
    }
}
