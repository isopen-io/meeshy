import Testing
import SwiftUI
import UIKit
@testable import MeeshyUI

/// K50, l'entonnoir (#26889) : un étage plus étroit que son libellé reste lisible, en clair et en sombre, aux grandes
/// tailles de texte. Les largeurs se lisent sur le rendu, pas sur une valeur recopiée.
@MainActor
@Suite("MeeshyChart — l'entonnoir")
struct MeeshyChartFunnelTests {

    private static let width: CGFloat = 360

    private static func point(_ id: String, _ value: Double, _ label: String) -> MeeshyChartPoint {
        MeeshyChartPoint(id: id, value: value, label: label, spoken: label)
    }

    /// La largeur peinte de chaque étage, lue juste sous son bord supérieur, au-dessus de son libellé.
    private static func paintedWidths(_ points: [MeeshyChartPoint], text: DynamicTypeSize) throws -> [CGFloat] {
        let chart = MeeshyChart(kind: .funnel, points: points, summary: "", tint: MeeshyColors.brandPrimary,
                                markers: [], animatesEntry: false)
            .frame(width: width)
            .environment(\.dynamicTypeSize, text)
        let renderer = ImageRenderer(content: chart)
        renderer.scale = 1
        let image = try #require(renderer.cgImage)
        #expect(image.width == Int(width))
        var pixels = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let context = try #require(CGContext(data: &pixels, width: image.width, height: image.height, bitsPerComponent: 8,
                                             bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                             bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let step = image.height / points.count
        return points.indices.map { index in
            let row = (index * step + 5) * image.width * 4
            return CGFloat((0..<image.width).filter { pixels[row + $0 * 4 + 3] > 30 }.count)
        }
    }

    private static func labelWidth(_ label: String, text: DynamicTypeSize) -> CGFloat {
        let font = UIFont.systemFont(ofSize: MeeshyFont.scaledPointSize(MeeshyFont.smallSize, at: text), weight: .semibold)
        return (label as NSString).size(withAttributes: [.font: font]).width
    }

    @Test("un étage étroit, ou nul, couvre son libellé, aussi en grand texte",
          arguments: [DynamicTypeSize.large, .accessibility3])
    func narrowStage_coversItsLabel(text: DynamicTypeSize) throws {
        let points = [Self.point("v", 400, "Visites 400"), Self.point("i", 1, "Inscriptions 1"), Self.point("a", 0, "Actifs 0")]
        let widths = try Self.paintedWidths(points, text: text)
        for (painted, point) in zip(widths, points) {
            #expect(painted >= Self.labelWidth(point.label, text: text), "\(point.label) : \(painted)")
            #expect(painted <= Self.width)
        }
        #expect(widths[1] == widths[2], "un étage plus petit ne paraît jamais plus large qu'un plus grand")
    }

    @Test("un étage plus large que son libellé garde sa part")
    func wideStage_keepsItsShare() throws {
        let points = [Self.point("v", 38, "Visites 38"), Self.point("i", 19, "Inscriptions 19")]
        let widths = try Self.paintedWidths(points, text: .large)
        #expect(abs(widths[0] - Self.width) <= 6)
        #expect(abs(widths[1] - Self.width / 2) <= 6)
    }

    @Test("le libellé se lit sur chaque étage, en clair comme en sombre", arguments: [false, true])
    func stageInk_isReadableOnEveryStage(isDark: Bool) {
        let tint = MeeshyKitRGB(color: MeeshyColors.brandPrimary)
        for index in 0..<4 {
            let density = MeeshyChartRecipe.stageDensity(index)
            let fill = tint.mixed(with: isDark ? .black : .white, share: 1 - density)
            let ink = MeeshyChartRecipe.stageInk(tint: tint, index: index, isDark: isDark)
            #expect(MeeshyKitRGB.contrast(ink, fill) >= 4.4, "étage \(index), sombre : \(isDark)")
        }
    }

    @Test("les étages et les passages grandissent avec le texte, et gardent leur hauteur au réglage par défaut")
    func heights_followTheTextSize() {
        #expect(MeeshyChartRecipe.stageHeight(textSize: 12) == 52)
        #expect(MeeshyChartRecipe.hopHeight(textSize: 12) == 24)
        #expect(MeeshyChartRecipe.stageHeight(textSize: 43) >= 43 * 1.2 + 4)
        #expect(MeeshyChartRecipe.hopHeight(textSize: 43) >= 43 * 1.2 + 4)
        let grown = MeeshyChartRecipe.resolve(kind: .funnel, size: .regular, pointCount: 3, hopCount: 2, textSize: 43)
        #expect(grown.plotHeight == 3 * MeeshyChartRecipe.stageHeight(textSize: 43) + 2 * MeeshyChartRecipe.hopHeight(textSize: 43))
    }
}
