import SwiftUI

/// **La découpe du sticker sur une page claire** (#26370) — le liseré blanc
/// d'un sticker n'a plus de bord sur une surface claire, et un dessin pâle s'y
/// fond. Un contour plus fin qu'un point suit sa silhouette (l'ombre suit le
/// canal alpha). Le thème sombre ne le porte pas : le liseré y suffit.
///
/// Mêmes valeurs que le web (`sticker-float.css`, `--sticker-cutout-edge`).
nonisolated enum StickerCutoutLaw {
    /// Opacité du contour en thème clair.
    static let lightEdgeOpacity: Double = 0.5
    /// Rayon du contour, en points : une ligne, pas un halo.
    static let edgeRadius: CGFloat = 0.6

    /// L'opacité du contour d'un thème : visible en clair, absente en sombre.
    static func edgeOpacity(in scheme: ColorScheme) -> Double {
        scheme == .light ? lightEdgeOpacity : 0
    }
}

struct StickerCutout: ViewModifier {
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content
            .shadow(color: Color.black.opacity(StickerCutoutLaw.edgeOpacity(in: colorScheme)),
                    radius: StickerCutoutLaw.edgeRadius, x: 0, y: 0)
    }
}
