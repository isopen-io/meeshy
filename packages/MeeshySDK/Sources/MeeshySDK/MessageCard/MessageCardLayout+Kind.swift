import Foundation

/// **LA PASTILLE DU TYPE** (#26087) — en tête de carte, contrat
/// `docs/product/imager-vue-finale.md` § 8 : Post, Réel, Story, Humeur ou Commentaire.
public struct MessageCardKindMark: Equatable, Sendable {
    /// Le signe — `nil` : le mot seul.
    public let glyph: MessageCardGlyph?
    /// Le mot — `nil` : le signe seul.
    public let word: String?
    public let kind: ImagerKind

    public init(_ painted: ImagerPaintedKind, word: String) {
        self.kind = painted.kind
        self.glyph = painted.icon ? painted.kind.glyph : nil
        self.word = painted.label ? word : nil
    }
}

public extension ImagerKind {
    var glyph: MessageCardGlyph {
        switch self {
        case .post: return .post
        case .reel: return .reel
        case .story: return .story
        case .mood: return .mood
        case .comment: return .comment
        }
    }
}

enum MessageCardKindMetrics {
    static let height: Double = 52
    static let radius: Double = 26
    static let pad: Double = 20
    static let glyph: Double = 28
    static let gap: Double = 12
    static let below: Double = 28
    static let font = MessageCardFont(face: .system(600), size: 26)
    /// La place qu'elle prend, en tête du contenu.
    static let span = height + below
}

extension MessageCardLayoutEngine {
    /// La pastille posée au départ de la colonne, et la zone qu'on y touche.
    func kindBadge(_ mark: MessageCardKindMark, left: Double, right: Double, y: Double, rtl: Bool) -> (ops: [MessageCardOp], region: MessageCardRegion) {
        typealias Metrics = MessageCardKindMetrics
        let written = mark.word.map { measure($0, Metrics.font).rounded(.up) } ?? 0
        let sign = mark.glyph == nil ? 0 : Metrics.glyph
        let between = mark.glyph == nil || mark.word == nil ? 0 : Metrics.gap
        let width = min(right - left, 2 * Metrics.pad + sign + between + written)
        let x: Double
        if input.disposition.decor.alignment == .center {
            x = (left + right - width) / 2
        } else {
            x = rtl ? right - width : left
        }
        let toward: Double = rtl ? -1 : 1
        let start = rtl ? x + width - Metrics.pad : x + Metrics.pad
        var ops: [MessageCardOp] = [.panel(MessageCardRectOp(x: x, y: y, width: width, height: Metrics.height, radius: Metrics.radius, color: palette.quotePanel))]
        if let glyph = mark.glyph {
            ops.append(.glyph(MessageCardGlyphOp(glyph: glyph, x: start + toward * sign / 2, y: y + Metrics.height / 2, size: sign, color: palette.accent)))
        }
        if let word = mark.word {
            ops.append(.text(MessageCardTextOp(
                text: word, x: start + toward * (sign + between), y: y + Metrics.height / 2 + Metrics.font.size * 0.36,
                font: Metrics.font, color: palette.quoteInk, align: rtl ? .right : .left, direction: MessageCardText.direction(of: word), pinned: true
            )))
        }
        return (ops, MessageCardRegion(part: .kind, x: x, y: y, width: width, height: Metrics.height))
    }
}
