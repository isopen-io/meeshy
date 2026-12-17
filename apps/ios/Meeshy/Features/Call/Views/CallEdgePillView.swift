import SwiftUI
import MeeshyUI

/// #24310 — la pilule de bord : le réseau et la durée de l'appel, sur le verre du kit, et rien d'autre.
/// Sa forme (cadre, bord, glissé) est décidée par `CallEdgePill` ; `CallBubbleView` la morphe depuis la
/// vignette et vers elle.
struct CallEdgePillView: View {
    let callManager: CallManager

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
        .meeshyGlass(in: RoundedRectangle(cornerRadius: CallEdgePill.cornerRadius, style: .continuous), tone: .theme)
        .accessibilityElement(children: .combine)
    }

    private var strength: CallSignalStrength {
        CallSignalStrength.from(level: callManager.liveVideoQualityLevel, connection: callManager.connectionQuality)
    }
}
