import SwiftUI
import MeeshyUI

/// **Les curseurs du réglage** (OPUS-15) : la dose de l'ambiance quand elle se
/// dose, la force du lissage quand « Lissage de peau » est choisi. Les deux
/// tiennent sous l'en-tête, dans la hauteur fixe du réglage (#21475).
nonisolated enum ComposerLookTuningSliders: Equatable, Sendable {
    case intensity
    case smoothing

    /// La hauteur d'un curseur : deux tiennent sous l'en-tête, à côté du pavé.
    static let height: CGFloat = 26

    static func rows(for look: ComposerPhotoLook) -> [ComposerLookTuningSliders] {
        (ComposerPhotoLookRule.grades(look.filter) ? [.intensity] : [])
            + (look.effect == .smoothing ? [.smoothing] : [])
    }
}

/// **La force du lissage** (OPUS-15, décision de Jacques) : le même
/// réglage que le curseur de l'appel, gardé d'une session à l'autre. Le viseur
/// suit chaque mouvement ; une photo figée se repeint.
struct ComposerSkinSmoothingRow: View {
    @State private var intensity = SkinRetouchSettingStore.load().smoothingIntensity

    var body: some View {
        let range = VideoFilterConfig.smoothingIntensityRange
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: "face.smiling")
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(.white)
                .accessibilityHidden(true)
            Slider(value: Binding(get: { Double(intensity) }, set: { choisie in
                       var reglage = SkinRetouchSettingStore.load()
                       reglage.smoothingIntensity = Float(choisie)
                       intensity = reglage.smoothingIntensity
                       SkinRetouchSettingStore.save(reglage)
                   }),
                   in: Double(range.lowerBound)...Double(range.upperBound))
                .tint(.white)
                .accessibilityLabel(CallEffectsCopy.smoothingStrength)
                .accessibilityValue(LocalizedNumber.percent(Int((intensity * 100).rounded())))
        }
        .frame(height: ComposerLookTuningSliders.height)
    }
}
