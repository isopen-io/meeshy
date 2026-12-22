import SwiftUI
import UIKit
import MeeshySDK

// MARK: - AppearanceDesignView (#10631, spec §§ 5.1, 8.2)
//
// Un building block AGNOSTIQUE : il prend un `AppearanceDesign`, le schéma et
// l'accent effectif, et peint — jamais de singleton Meeshy, jamais de décision
// « quel fond, quand » (l'orchestration est app-side). Motif : une tuile rendue
// une fois (cache borné) puis répétée ; illustration et dégradé : `Canvas`.
// Équatable : un fond ne se redessine que si (modèle, schéma, accent, source de
// dérive, surface) change. Une tuile DROITE suit la source de dérive qu'on lui
// donne (`AppearanceTileDrift`, #24363) ; sans source, elle reste fixe.
//
// La PROFONDEUR (#25915, #25917) se peint dans l'ordre de la référence
// (`designToSvg`, `@meeshy/shared`) : motif ou scène — le dégradé `backdrop` à
// la place de l'aplat, les couches de la plus lente à la plus rapide, puis la
// forme ; dégradé — la forme, puis les couches. La couche Lottie, posée par
// l'hôte, reste au-dessus de tout.

public struct AppearanceDesignView: View, Equatable {
    public let design: AppearanceDesign
    public let isDark: Bool
    public let accentHex: String
    /// La course qui fait dériver une tuile droite ; `nil` : le motif reste fixe.
    public let drift: AppearanceTileDriftSource?
    /// Où le fond se peint : la surface fixe l'encre admise d'une couche de profondeur.
    public let surface: AppearanceSurface

    @Environment(\.displayScale) private var displayScale
    @Environment(\.layoutDirection) private var layoutDirection

    public init(
        design: AppearanceDesign,
        isDark: Bool,
        accentHex: String,
        drift: AppearanceTileDriftSource? = nil,
        surface: AppearanceSurface = .wallpaper
    ) {
        self.design = design
        self.isDark = isDark
        self.accentHex = accentHex
        self.drift = drift
        self.surface = surface
    }

    nonisolated public static func == (lhs: AppearanceDesignView, rhs: AppearanceDesignView) -> Bool {
        lhs.design == rhs.design && lhs.isDark == rhs.isDark && lhs.accentHex == rhs.accentHex
            && lhs.drift === rhs.drift && lhs.surface == rhs.surface
    }

    private var palette: AppearanceDesignPalette { design.palette(isDark ? .dark : .light) }

    public var body: some View {
        ZStack {
            ground
            if design.style == .gradient {
                shape
                depthLayers
            } else {
                depthLayers
                shape
            }
        }
        .accessibilityHidden(true)
    }

    // MARK: Fond et profondeur

    /// Sous la forme : le dégradé de profondeur s'il y en a un, sinon l'aplat de la palette.
    @ViewBuilder private var ground: some View {
        if design.style != .gradient, let backdrop = design.depth?.backdrop {
            AppearanceGradientCanvas(gradient: backdrop, palette: palette, accentHex: accentHex)
        } else {
            Color(hex: palette.base)
        }
    }

    @ViewBuilder private var depthLayers: some View {
        if let depth = design.depth {
            AppearanceDepthLayersView(
                design: design,
                layers: depth.layersByDistance(for: surface),
                isDark: isDark,
                accentHex: accentHex,
                drift: drift
            )
        }
    }

    @ViewBuilder private var shape: some View {
        switch design.style {
        case .pattern: patternLayer
        case .illustration: illustrationLayer
        case .gradient: gradientLayer
        }
    }

    // MARK: Motif

    @ViewBuilder private var patternLayer: some View {
        if let tile = design.tile,
           let image = AppearanceTileRenderer.tileImage(design: design, isDark: isDark, accentHex: accentHex, displayScale: displayScale) {
            if let drift, AppearanceTileDrift.period(of: design) != nil {
                AppearanceDriftingTileLayer(image: image, source: drift)
            } else {
                AppearanceFixedTile(image: image, rotation: tile.rotation)
            }
        }
    }

    // MARK: Illustration

    @ViewBuilder private var illustrationLayer: some View {
        if let scene = design.scene, scene.width > 0, scene.height > 0 {
            let palette = palette
            let accentHex = accentHex
            let isRTL = layoutDirection == .rightToLeft
            Canvas { context, size in
                let scale = min(size.width / scene.width, size.height / scene.height)
                let drawn = CGSize(width: scene.width * scale, height: scene.height * scale)
                let origin = Self.origin(anchor: scene.anchor, drawn: drawn, in: size, isRTL: isRTL)
                for stroke in scene.paths {
                    var path = SVGPathData.make(stroke.d)
                    path = path.applying(CGAffineTransform(scaleX: scale, y: scale).concatenating(CGAffineTransform(translationX: origin.x, y: origin.y)))
                    let color = AppearancePaint.color(stroke.role, palette: palette, accentHex: accentHex).opacity(stroke.opacity)
                    if let width = stroke.width {
                        context.stroke(path, with: .color(color), lineWidth: width * scale)
                    } else {
                        context.fill(path, with: .color(color))
                    }
                }
            }
        }
    }

    /// Le coin haut-gauche du dessin : `bottom` centré en bas, `center` centré,
    /// `bottom-end` au bord de FIN (miroir en RTL).
    nonisolated static func origin(anchor: AppearanceSceneAnchor, drawn: CGSize, in size: CGSize, isRTL: Bool) -> CGPoint {
        switch anchor {
        case .bottom: return CGPoint(x: (size.width - drawn.width) / 2, y: size.height - drawn.height)
        case .center: return CGPoint(x: (size.width - drawn.width) / 2, y: (size.height - drawn.height) / 2)
        case .bottomEnd: return CGPoint(x: isRTL ? 0 : size.width - drawn.width, y: size.height - drawn.height)
        }
    }

    // MARK: Dégradé

    @ViewBuilder private var gradientLayer: some View {
        if let gradient = design.gradient {
            AppearanceGradientCanvas(gradient: gradient, palette: palette, accentHex: accentHex)
        }
    }
}
