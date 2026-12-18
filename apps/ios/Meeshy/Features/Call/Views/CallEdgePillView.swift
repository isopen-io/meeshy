import SwiftUI
import MeeshyUI

/// #24310 — la pilule de bord : le réseau et la durée de l'appel, sur le verre du kit, et rien d'autre.
/// Sa forme (cadre, bord, glissé) est décidée par `CallEdgePill` ; `CallBubbleView` la morphe depuis la
/// vignette et vers elle.
struct CallEdgePillView: View {
    let callManager: CallManager
    let corners: CallEdgeCorners

    var body: some View {
        CallDurationClock {
            HStack(spacing: MeeshySpacing.xs) {
                CallSignalGlyph(strength: strength)
                Text(callManager.formattedDuration)
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .accessibilityValue(callManager.spokenDuration)
            }
            .padding(.horizontal, MeeshySpacing.sm)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .meeshyGlass(in: CallEdgeTabShape(corners: corners), tone: .theme)
        .accessibilityElement(children: .combine)
    }

    private var strength: CallSignalStrength {
        CallSignalStrength.from(level: callManager.liveVideoQualityLevel, connection: callManager.connectionQuality)
    }
}

/// #24366 — la forme à coins individuels de la vignette qui devient l'onglet collé au bord.
nonisolated struct CallEdgeTabShape: Shape {
    let corners: CallEdgeCorners

    func path(in rect: CGRect) -> Path {
        let limit = min(rect.width, rect.height) / 2
        let tl = min(corners.topLeading, limit), tr = min(corners.topTrailing, limit)
        let br = min(corners.bottomTrailing, limit), bl = min(corners.bottomLeading, limit)
        var path = Path()
        path.move(to: CGPoint(x: rect.minX + tl, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX - tr, y: rect.minY))
        path.addArc(tangent1End: CGPoint(x: rect.maxX, y: rect.minY), tangent2End: CGPoint(x: rect.maxX, y: rect.maxY), radius: tr)
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - br))
        path.addArc(tangent1End: CGPoint(x: rect.maxX, y: rect.maxY), tangent2End: CGPoint(x: rect.minX, y: rect.maxY), radius: br)
        path.addLine(to: CGPoint(x: rect.minX + bl, y: rect.maxY))
        path.addArc(tangent1End: CGPoint(x: rect.minX, y: rect.maxY), tangent2End: CGPoint(x: rect.minX, y: rect.minY), radius: bl)
        path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + tl))
        path.addArc(tangent1End: CGPoint(x: rect.minX, y: rect.minY), tangent2End: CGPoint(x: rect.maxX, y: rect.minY), radius: tl)
        path.closeSubpath()
        return path
    }
}
