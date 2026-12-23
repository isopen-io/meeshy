import UIKit
import SwiftUI
import MeeshySDK

// MARK: - Le rendu d'une tuile de motif (#10631, spec § 8.2)
//
// `UIGraphicsImageRenderer` plutôt qu'`ImageRenderer` : un rendu hors écran
// déterministe, sans SwiftUI, qui lit les MÊMES chemins que le web
// (`designTileSvg`) par `SVGPathData`. Les nombres du contrat sont en unités de
// tuile ; `scale` agrandit la tuile (0,5…3), jamais l'épaisseur seule.

@MainActor
enum AppearanceTileRenderer {

    /// Une tuile ne se rend jamais au-delà de @2x : ses traits sont posés à 12 % d'opacité au plus,
    /// et un @3x coûtait 6 à 14 Mo PAR tuile pour une différence que l'œil ne voit pas (#24363).
    static let maxRenderScale: CGFloat = 2

    /// L'échelle de rendu d'une tuile pour un écran : celle de l'écran, plafonnée.
    static func renderScale(forDisplayScale displayScale: CGFloat) -> CGFloat {
        min(max(displayScale, 1), maxRenderScale)
    }

    /// La tuile du motif. Sans profondeur, elle porte l'aplat de la palette (une bitmap opaque) ;
    /// avec, elle est TRANSPARENTE : elle se pose sur le dégradé et les couches sans les recouvrir (#25917).
    static func tileImage(design: AppearanceDesign, isDark: Bool, accentHex: String, displayScale: CGFloat) -> UIImage? {
        guard let tile = design.tile, tile.width > 0, tile.height > 0 else { return nil }
        let scale = renderScale(forDisplayScale: displayScale)
        let key = AppearanceTileCache.key(design: design, isDark: isDark, accentHex: accentHex, displayScale: scale)
        return AppearanceTileCache.shared.image(forKey: key) {
            render(tile: tile, palette: design.palette(isDark ? .dark : .light), accentHex: accentHex, displayScale: scale, grounded: design.depth == nil)
        }
    }

    /// La tuile d'une couche de profondeur : transparente, au même plafond @2x, dans le même cache borné.
    static func layerImage(design: AppearanceDesign, layer: AppearanceDepthLayer, isDark: Bool, accentHex: String, displayScale: CGFloat) -> UIImage? {
        guard layer.tile.width > 0, layer.tile.height > 0 else { return nil }
        let scale = renderScale(forDisplayScale: displayScale)
        let key = AppearanceTileCache.key(design: design, isDark: isDark, accentHex: accentHex, displayScale: scale) + "|depth#\(layer.hashValue)"
        return AppearanceTileCache.shared.image(forKey: key) {
            render(tile: layer.tile, palette: design.palette(isDark ? .dark : .light), accentHex: accentHex, displayScale: scale, grounded: false)
        }
    }

    private static func render(tile: AppearanceDesignTile, palette: AppearanceDesignPalette, accentHex: String, displayScale: CGFloat, grounded: Bool) -> UIImage {
        let scale = CGFloat(tile.scale)
        let size = CGSize(width: tile.width * scale, height: tile.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = displayScale
        format.opaque = grounded
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            let cg = context.cgContext
            if grounded {
                cg.setFillColor(UIColor(Color(hex: palette.base)).cgColor)
                cg.fill(CGRect(origin: .zero, size: size))
            }
            cg.scaleBy(x: scale, y: scale)
            for stroke in tile.paths {
                draw(stroke, palette: palette, accentHex: accentHex, in: cg)
            }
        }
    }

    static func draw(_ stroke: AppearanceDesignStroke, palette: AppearanceDesignPalette, accentHex: String, in cg: CGContext) {
        let color = UIColor(AppearancePaint.color(stroke.role, palette: palette, accentHex: accentHex)).withAlphaComponent(stroke.opacity)
        cg.addPath(SVGPathData.make(stroke.d).cgPath)
        if let width = stroke.width {
            cg.setStrokeColor(color.cgColor)
            cg.setLineWidth(width)
            cg.strokePath()
        } else {
            cg.setFillColor(color.cgColor)
            cg.fillPath()
        }
    }
}
