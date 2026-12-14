import SwiftUI
import MeeshySDK

/// Les jauges d'un item de pack (#23532), posées sous les textes de ses zones, dans le carré de 512 : la pièce
/// graduée que l'actif n'a plus, à la valeur que sa zone écrit — comme le web la pose (`render.ts`).
struct StickerGaugeOverlay: View {
    let gauges: [StickerGaugePose]

    var body: some View {
        Canvas { context, size in
            let k = min(size.width, size.height) / CGFloat(StickerPackRevisionLimits.canvas)
            context.scaleBy(x: k, y: k)
            gauges.forEach { StickerGaugePainter.paint($0, in: context) }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Le peintre des jauges, partagé par les items de pack et les Instants du catalogue : chaque forme posée par la
/// loi (`StickerValueGauge.shapes(at:)`), dans la matrice du dessin. Aucun calcul de valeur ici.
enum StickerGaugePainter {

    static func paint(_ pose: StickerGaugePose, in context: GraphicsContext) {
        var local = context
        if let m = pose.matrix, m.count == 6 {
            local.concatenate(CGAffineTransform(a: m[0], b: m[1], c: m[2], d: m[3], tx: m[4], ty: m[5]))
        }
        pose.shapes.forEach { paint($0, in: local) }
    }

    static func paint(_ shape: StickerGaugeShape, in context: GraphicsContext) {
        var painted = context
        switch shape {
        case let .arc(cx, cy, r, from, to, width, cap, paint, opacity):
            guard abs(to - from) > 1e-6 else { return }
            var path = Path()
            path.addRelativeArc(center: CGPoint(x: cx, y: cy), radius: r, startAngle: .degrees(from), delta: .degrees(to - from))
            guard let shading = Self.shading(paint, over: path) else { return }
            painted.opacity = opacity
            painted.stroke(path, with: shading, style: StrokeStyle(lineWidth: width, lineCap: lineCap(cap)))
        case let .bar(x, y, width, height, radius, paint, opacity):
            let rect = CGRect(x: x, y: y, width: width, height: height)
            let corner = CGSize(width: min(radius, width / 2), height: min(radius, height / 2))
            let path = Path(roundedRect: rect, cornerSize: corner)
            guard let shading = Self.shading(paint, over: path) else { return }
            painted.opacity = opacity
            painted.fill(path, with: shading)
        case let .needle(x1, y1, x2, y2, width, cap, paint, opacity):
            var path = Path()
            path.move(to: CGPoint(x: x1, y: y1))
            path.addLine(to: CGPoint(x: x2, y: y2))
            guard let shading = Self.shading(paint, over: path) else { return }
            painted.opacity = opacity
            painted.stroke(path, with: shading, style: StrokeStyle(lineWidth: width, lineCap: lineCap(cap)))
        case let .knob(cx, cy, r, fill, stroke, strokeWidth):
            let path = Path(ellipseIn: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
            painted.fill(path, with: .color(StickerZoneStyle.color(fill)))
            if let stroke, strokeWidth > 0 {
                painted.stroke(path, with: .color(StickerZoneStyle.color(stroke)), lineWidth: strokeWidth)
            }
        }
    }

    /// Une couleur, ou un dégradé posé sur la boîte de la forme sans son trait (`objectBoundingBox` en SVG) ; une
    /// boîte plate ne porte aucun dégradé, et la forme ne se peint pas, comme sur le web.
    static func shading(_ paint: StickerGaugePaint, over path: Path) -> GraphicsContext.Shading? {
        switch paint {
        case .color(let hex):
            return .color(StickerZoneStyle.color(hex))
        case let .gradient(from, to, x1, y1, x2, y2):
            let box = path.cgPath.boundingBoxOfPath
            guard box.width > 0, box.height > 0 else { return nil }
            return .linearGradient(Gradient(colors: [StickerZoneStyle.color(from), StickerZoneStyle.color(to)]),
                                   startPoint: CGPoint(x: box.minX + x1 * box.width, y: box.minY + y1 * box.height),
                                   endPoint: CGPoint(x: box.minX + x2 * box.width, y: box.minY + y2 * box.height))
        }
    }

    static func lineCap(_ cap: StickerGaugeCap) -> CGLineCap {
        switch cap {
        case .round: .round
        case .butt: .butt
        }
    }
}
