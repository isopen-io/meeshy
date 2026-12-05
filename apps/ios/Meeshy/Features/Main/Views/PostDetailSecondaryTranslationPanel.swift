import SwiftUI
import MeeshySDK
import MeeshyUI

/// Panneau de traduction secondaire inline d'un post, au détail comme sur la
/// carte du fil : séparateur coloré par langue, NOM de la langue, texte
/// traduit. Le drapeau n'y figure pas : la puce active de l'en-tête le montre
/// déjà (#21859).
struct PostDetailSecondaryTranslationPanel: View {
    let content: String
    let code: String
    var textFont: Font = .subheadline
    var horizontalInset: CGFloat = MeeshySpacing.lg
    var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        let langColor = Color(hex: LanguageDisplay.colorHex(for: code))
        let display = LanguageDisplay.from(code: code)
        VStack(spacing: 0) {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Rectangle().fill(langColor.opacity(0.4)).frame(height: 1)
                Circle().fill(langColor).frame(width: 4, height: 4)
                Rectangle().fill(langColor.opacity(0.4)).frame(height: 1)
            }
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                if let display {
                    Text(display.name)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(langColor)
                }
                Text(content)
                    .font(textFont)
                    .foregroundStyle(theme.textPrimary.opacity(0.8))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, MeeshySpacing.sm)
            .padding(.horizontal, MeeshySpacing.smPlus)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(langColor.opacity(0.08))
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
        }
        .padding(.horizontal, horizontalInset)
        .padding(.top, MeeshySpacing.xsPlus)
        .transition(.opacity.combined(with: .move(edge: .top)))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(String(format: String(localized: "a11y.post.secondary_translation", defaultValue: "Traduction en %1$@ : %2$@", bundle: .main), display?.name ?? code, content))
    }
}
