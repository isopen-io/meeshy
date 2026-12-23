import SwiftUI
import MeeshySDK

// MARK: - Le dégradé d'un fond (#10631, #25917)
//
// Un dégradé linéaire orienté et ses taches radiales, peints par `Canvas`. Il
// peint la FORME d'un fond de style `gradient` comme le `backdrop` d'une
// profondeur (#25915) : la même donnée (`AppearanceDesignGradient`), le même
// dessin que la référence (`gradientShapeMarkup`, `@meeshy/shared`).

struct AppearanceGradientCanvas: View {
    let gradient: AppearanceDesignGradient
    let palette: AppearanceDesignPalette
    let accentHex: String

    var body: some View {
        let gradient = gradient
        let palette = palette
        let accentHex = accentHex
        Canvas { context, size in
            Self.paint(gradient, palette: palette, accentHex: accentHex, in: &context, size: size)
        }
    }

    private static func paint(_ gradient: AppearanceDesignGradient, palette: AppearanceDesignPalette, accentHex: String, in context: inout GraphicsContext, size: CGSize) {
        let radians = gradient.angle * .pi / 180
        let dx = sin(radians) / 2
        let dy = -cos(radians) / 2
        let stops = gradient.stops.map {
            Gradient.Stop(color: AppearancePaint.color($0.role, palette: palette, accentHex: accentHex), location: $0.at)
        }
        context.fill(
            Path(CGRect(origin: .zero, size: size)),
            with: .linearGradient(
                Gradient(stops: stops),
                startPoint: CGPoint(x: (0.5 - dx) * size.width, y: (0.5 - dy) * size.height),
                endPoint: CGPoint(x: (0.5 + dx) * size.width, y: (0.5 + dy) * size.height)
            )
        )
        let reach = max(size.width, size.height)
        for blob in gradient.blobs {
            let color = AppearancePaint.color(blob.role, palette: palette, accentHex: accentHex)
            let center = CGPoint(x: blob.x * size.width, y: blob.y * size.height)
            let radius = blob.r * reach
            context.fill(
                Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)),
                with: .radialGradient(
                    Gradient(colors: [color.opacity(blob.opacity), color.opacity(0)]),
                    center: center, startRadius: 0, endRadius: radius
                )
            )
        }
    }
}
