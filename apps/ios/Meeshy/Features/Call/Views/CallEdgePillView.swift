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

/// #24389 — la fin d'un appel réduit, dite sur la vignette ou sur la pilule de bord : le motif de la carte de fin du
/// plein écran et la durée, sur le verre du kit, avant que la forme se résorbe.
struct CallReducedFarewellFace: View {
    let title: String
    let duration: String?
    let corners: CallEdgeCorners

    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.primary)
            if let duration {
                Text(duration)
                    .font(.caption2.weight(.medium).monospacedDigit())
                    .foregroundStyle(.secondary)
            }
        }
        .multilineTextAlignment(.center)
        .lineLimit(2)
        .minimumScaleFactor(0.6)
        .padding(MeeshySpacing.xs)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .meeshyGlass(in: CallEdgeTabShape(corners: corners), tone: .theme)
        .accessibilityHidden(true)
    }
}

/// #24366 — la forme à coins individuels de la vignette qui devient l'onglet collé au bord.
nonisolated struct CallEdgeTabShape: Shape {
    var corners: CallEdgeCorners

    var animatableData: CallEdgeCorners.AnimatableData {
        get { corners.animatableData }
        set { corners.animatableData = newValue }
    }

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

/// #24371 — la scène du passage vignette ↔ pilule de bord : UNE forme dont le cadre, les coins et la progression
/// sont ses données animables. SwiftUI rejoue son corps à chaque image du ressort ; la vidéo, la découpe et le verre
/// reçoivent donc chaque taille intermédiaire, au lieu de sauter à la forme finale.
struct CallEdgeMorphStage<Vignette: View, Pill: View>: View, Animatable {
    var pose: CallEdgeMorphPose
    @ViewBuilder let vignette: (CGSize, CallEdgeCorners) -> Vignette
    @ViewBuilder let pill: (CallEdgeCorners) -> Pill

    var animatableData: CallEdgeMorphPose.AnimatableData {
        get { pose.animatableData }
        set { pose.animatableData = newValue }
    }

    var body: some View {
        ZStack {
            vignette(pose.frame.size, pose.corners)
                .opacity(1 - Double(pose.progress))
            pill(pose.corners)
                .frame(width: pose.frame.width, height: pose.frame.height)
                .opacity(Double(pose.progress))
                .allowsHitTesting(pose.progress > 0)
                .accessibilityHidden(pose.progress == 0)
        }
        .frame(width: pose.frame.width, height: pose.frame.height)
    }
}

nonisolated extension CallEdgeCorners {
    typealias AnimatableData = AnimatablePair<AnimatablePair<CGFloat, CGFloat>, AnimatablePair<CGFloat, CGFloat>>

    var animatableData: AnimatableData {
        get { AnimatablePair(AnimatablePair(topLeading, bottomLeading), AnimatablePair(bottomTrailing, topTrailing)) }
        set {
            self = CallEdgeCorners(topLeading: newValue.first.first, bottomLeading: newValue.first.second,
                                   bottomTrailing: newValue.second.first, topTrailing: newValue.second.second)
        }
    }
}

nonisolated extension CallEdgeMorphPose {
    typealias AnimatableData = AnimatablePair<AnimatablePair<CGRect.AnimatableData, CallEdgeCorners.AnimatableData>, CGFloat>

    var animatableData: AnimatableData {
        get { AnimatablePair(AnimatablePair(frame.animatableData, corners.animatableData), progress) }
        set {
            frame.animatableData = newValue.first.first
            corners.animatableData = newValue.first.second
            progress = newValue.second
        }
    }
}
