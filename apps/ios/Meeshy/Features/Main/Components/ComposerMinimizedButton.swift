import SwiftUI
import MeeshyUI

/// Le composeur REPLIÉ : deux boutons flottants, « Vocal » et « Écrire », qui
/// déplient la barre. Sorti de `UniversalComposerBar` (cohésion, #10988) : il
/// ne lit que des valeurs et rend ses deux gestes à la barre.
struct ComposerMinimizedButton: View {
    let showsVoice: Bool
    let isDark: Bool
    let mutedColor: Color
    let accent: Color
    let secondary: Color
    let onVoice: () -> Void
    let onWrite: () -> Void

    private var captionColor: Color { isDark ? .white.opacity(0.5) : mutedColor }

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            if showsVoice {
                Button {
                    HapticFeedback.medium()
                    onVoice()
                } label: {
                    VStack(spacing: MeeshySpacing.xxs) {
                        voiceDisc
                        caption(String(localized: "composer.minimized.voice", defaultValue: "Vocal", bundle: .main))
                    }
                }
                .buttonStyle(MeeshyGlassPressStyle())
            }

            Button {
                HapticFeedback.medium()
                onWrite()
            } label: {
                VStack(spacing: MeeshySpacing.xxs) {
                    writeDisc
                    caption(String(localized: "composer.minimized.write", defaultValue: "Écrire", bundle: .main))
                }
            }
        }
        .padding(.trailing, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.md)
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    /// Le disque Vocal : bouton de verre du kit à 44 pt, teinté du rouge
    /// sémantique de l'enregistrement. Une FACE, jamais un `MeeshyGlassButton`
    /// imbriqué dans le bouton qui porte aussi la légende.
    private var voiceDisc: some View {
        MeeshyGlassButtonFace(systemImage: "mic.fill", size: .s44, tint: MeeshyColors.error)
    }

    private var writeDisc: some View {
        ZStack {
            Circle()
                .fill(LinearGradient(colors: [accent, secondary], startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(width: 50, height: 50)
                .shadow(color: accent.opacity(0.4), radius: 8, y: 3)

            Image(systemName: "square.and.pencil")
                .font(.title3.weight(.semibold))
                .foregroundStyle(Color.white)
        }
    }

    private func caption(_ text: String) -> some View {
        Text(text)
            .font(.caption2).fontWeight(.semibold)
            .foregroundStyle(captionColor)
    }
}
