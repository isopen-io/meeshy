import Foundation

/// Une pièce posée à une fraction, dans le repère de la jauge : `StickerGaugeShape` de
/// `packages/shared/types/sticker-gauge.ts`. Les angles sont en degrés, 0 à trois heures, dans le sens des
/// aiguilles d'une montre (l'axe des y descend).
public enum StickerGaugeShape: Hashable, Sendable {
    case arc(cx: Double, cy: Double, r: Double, from: Double, to: Double, width: Double,
             cap: StickerGaugeCap, paint: StickerGaugePaint, opacity: Double)
    case bar(x: Double, y: Double, width: Double, height: Double, radius: Double,
             paint: StickerGaugePaint, opacity: Double)
    case needle(x1: Double, y1: Double, x2: Double, y2: Double, width: Double,
                cap: StickerGaugeCap, paint: StickerGaugePaint, opacity: Double)
    case knob(cx: Double, cy: Double, r: Double, fill: String, stroke: String?, strokeWidth: Double)

    /// Le bout de la pièce : la fin de l'arc, l'extrémité droite de la barre, la pointe de l'aiguille.
    var end: (x: Double, y: Double) {
        switch self {
        case let .arc(cx, cy, r, _, to, _, _, _, _): return Self.point(cx: cx, cy: cy, r: r, degrees: to)
        case let .bar(x, y, width, height, _, _, _): return (x + width, y + height / 2)
        case let .needle(_, _, x2, y2, _, _, _, _): return (x2, y2)
        case let .knob(cx, cy, _, _, _, _): return (cx, cy)
        }
    }

    static func point(cx: Double, cy: Double, r: Double, degrees: Double) -> (x: Double, y: Double) {
        let radians = degrees * .pi / 180
        return (cx + r * cos(radians), cy + r * sin(radians))
    }
}

extension StickerValueGauge {

    /// Les pièces de la jauge posées à cette fraction, dans l'ordre où elles se peignent ; un bouton se pose au
    /// bout de la pièce qu'il nomme.
    public func shapes(at fraction: Double) -> [StickerGaugeShape] {
        pieces.reduce(into: [StickerGaugeShape]()) { shapes, piece in
            switch piece {
            case .arc(let arc):
                shapes.append(.arc(cx: arc.cx, cy: arc.cy, r: arc.r, from: arc.start, to: arc.start + arc.sweep * fraction,
                                   width: arc.width, cap: arc.cap, paint: Self.paint(arc.paint, bands: arc.bands, at: fraction),
                                   opacity: arc.opacity))
            case .bar(let bar):
                shapes.append(.bar(x: bar.x, y: bar.y, width: Swift.max(bar.floor, bar.width * fraction), height: bar.height,
                                   radius: bar.radius, paint: Self.paint(bar.paint, bands: bar.bands, at: fraction),
                                   opacity: bar.opacity))
            case .needle(let needle):
                let turn = needle.start + needle.sweep * fraction
                let inner = StickerGaugeShape.point(cx: needle.cx, cy: needle.cy, r: needle.from, degrees: turn)
                let outer = StickerGaugeShape.point(cx: needle.cx, cy: needle.cy, r: needle.to, degrees: turn)
                shapes.append(.needle(x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y, width: needle.width,
                                      cap: needle.cap, paint: needle.paint, opacity: needle.opacity))
            case .knob(let knob):
                guard shapes.indices.contains(knob.on) else { return }
                let anchor = shapes[knob.on].end
                shapes.append(.knob(cx: anchor.x, cy: anchor.y, r: knob.r, fill: knob.fill, stroke: knob.stroke,
                                    strokeWidth: knob.strokeWidth))
            }
        }
    }

    /// La première bande dont `upTo` atteint la fraction l'emporte, la peinture de la pièce au-delà.
    private static func paint(_ paint: StickerGaugePaint, bands: [StickerGaugeBand]?, at fraction: Double) -> StickerGaugePaint {
        bands?.first { fraction <= $0.upTo }?.paint ?? paint
    }
}

/// Une jauge posée à la valeur que son emplacement écrit : ses pièces et la matrice du dessin, prêtes à peindre.
public struct StickerGaugePose: Equatable, Sendable {
    /// `[a, b, c, d, e, f]` ; `nil`, l'identité.
    public let matrix: [Double]?
    public let shapes: [StickerGaugeShape]

    public init(matrix: [Double]?, shapes: [StickerGaugeShape]) {
        self.matrix = matrix
        self.shapes = shapes
    }
}

extension StickerValueGauge {
    /// La jauge posée pour ce texte ; `nil` quand il ne dit aucune valeur : rien ne se peint.
    public func pose(for text: String) -> StickerGaugePose? {
        fraction(for: text).map { StickerGaugePose(matrix: m, shapes: shapes(at: $0)) }
    }
}
