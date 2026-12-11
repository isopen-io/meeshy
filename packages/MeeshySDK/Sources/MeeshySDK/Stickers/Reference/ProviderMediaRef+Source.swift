import Foundation

/// Ce que sert un fournisseur d'un média : son adresse chez lui, son titre (absent ⇒ vide) et ses
/// dimensions. Le fournisseur et le média restent ceux qu'il écrit : la référence dit s'ils voyagent.
public struct ProviderMediaSource: Hashable, Sendable {
    public let provider: String
    public let media: String
    public let slug: String
    public let title: String?
    public let width: Int
    public let height: Int

    public init(provider: String, media: String, slug: String, title: String?, width: Int, height: Int) {
        self.provider = provider
        self.media = media
        self.slug = slug
        self.title = title
        self.width = width
        self.height = height
    }
}

extension ProviderMediaRef {

    /// La référence qu'un panneau envoie pour un média de fournisseur — `providerMediaRef` du shared —, ou
    /// `nil` : ce média ne s'envoie pas, et le panneau ne le montre pas. Le slug ne se réécrit jamais ; le
    /// titre se normalise et ne fait jamais tomber la référence ; des dimensions plus grandes que la borne
    /// s'y ramènent, proportions gardées. Ce qu'il rend, la lecture l'accepte à l'identique.
    public init?(source: ProviderMediaSource) {
        guard let edges = ProviderMediaEdges(width: source.width, height: source.height),
              let ref = Self.read([
                  "provider": .string(source.provider),
                  "media": .string(source.media),
                  "slug": .string(source.slug),
                  "title": .string(ProviderMediaTitle.normalized(source.title)),
                  "width": .number(Double(edges.width)),
                  "height": .number(Double(edges.height)),
              ])
        else { return nil }
        self = ref
    }
}

/// Les dimensions d'un média ramenées à `maxProviderEdge` sur leur grand côté, proportions gardées : chaque
/// côté devient max(1, arrondi(côté × borne ÷ grand côté)), calculé en double dans cet ordre, la moitié
/// vers le haut.
struct ProviderMediaEdges: Equatable {
    let width: Int
    let height: Int

    init?(width: Int, height: Int) {
        let source = 1...StickerRefLimits.maxProviderSourceEdge
        guard source.contains(width), source.contains(height) else { return nil }
        let longest = max(width, height)
        guard longest > StickerRefLimits.maxProviderEdge else {
            self.width = width
            self.height = height
            return
        }
        let scaled = { (edge: Int) -> Int in
            let exact = Double(edge) * Double(StickerRefLimits.maxProviderEdge) / Double(longest)
            return max(1, Int(exact.rounded(.toNearestOrAwayFromZero)))
        }
        self.width = scaled(width)
        self.height = scaled(height)
    }
}

/// **Le titre d'un média de fournisseur tel qu'il part** : (1) un séparateur devient une espace, tout autre
/// caractère interdit s'efface ; (2) une balise hors d'un drapeau dessiné efface toutes les balises ; (3) les
/// espaces U+0020 se resserrent et quittent les bords ; (4) au-delà de la borne, le plus long début de
/// points de code entiers qui tienne en une unité de moins, rejoué par (2) et (3), suivi de « … ».
enum ProviderMediaTitle {

    /// La part des caractères interdits qui SÉPARE des mots : contrôles C0 et C1, séparateurs de ligne et de paragraphe.
    static let separators: [ClosedRange<UInt32>] = [0x0000...0x001F, 0x007F...0x009F, 0x2028...0x2029]

    private static let space: Unicode.Scalar = " "
    private static let ellipsis = "\u{2026}"

    static func normalized(_ title: String?) -> String {
        let clean = cleaned(withoutForbidden(Array((title ?? "").unicodeScalars)))
        let limit = StickerRefLimits.maxProviderTitleLength
        guard units(clean) > limit else { return text(clean) }
        return text(cleaned(head(of: clean, within: limit - 1))) + ellipsis
    }

    private static func withoutForbidden(_ scalars: [Unicode.Scalar]) -> [Unicode.Scalar] {
        scalars.compactMap { scalar in
            if StickerTextLaw.contains(separators, scalar.value) { return space }
            return StickerTextLaw.contains(StickerTextLaw.forbidden, scalar.value) ? nil : scalar
        }
    }

    private static func cleaned(_ scalars: [Unicode.Scalar]) -> [Unicode.Scalar] {
        tight(withoutStrayTags(scalars))
    }

    private static func withoutStrayTags(_ scalars: [Unicode.Scalar]) -> [Unicode.Scalar] {
        StickerTextLaw.tagsOnlyInFlags(scalars.map(\.value)) ? scalars : scalars.filter { !StickerTextLaw.isTag($0.value) }
    }

    private static func tight(_ scalars: [Unicode.Scalar]) -> [Unicode.Scalar] {
        let tight = scalars.indices.compactMap { index -> Unicode.Scalar? in
            scalars[index] == space && index > 0 && scalars[index - 1] == space ? nil : scalars[index]
        }
        let start = tight.first == space ? 1 : 0
        let end = tight.count > start && tight.last == space ? tight.count - 1 : tight.count
        return Array(tight[start..<end])
    }

    /// Le plus long début de points de code ENTIERS qui tienne en `limit` unités UTF-16 : une paire de
    /// substitution ne se coupe pas.
    private static func head(of scalars: [Unicode.Scalar], within limit: Int) -> [Unicode.Scalar] {
        var used = 0
        var count = 0
        for scalar in scalars.prefix(limit) {
            let width = scalar.utf16.count
            guard used + width <= limit else { break }
            used += width
            count += 1
        }
        return Array(scalars.prefix(count))
    }

    private static func units(_ scalars: [Unicode.Scalar]) -> Int {
        scalars.reduce(0) { $0 + $1.utf16.count }
    }

    private static func text(_ scalars: [Unicode.Scalar]) -> String {
        var view = String.UnicodeScalarView()
        view.append(contentsOf: scalars)
        return String(view)
    }
}
