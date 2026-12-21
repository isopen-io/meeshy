import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'entrée du composer en tête du fil iPad : son propre visage, le champ
/// « Partager quelque chose… », qui ouvre le composer (`onCompose`), et le
/// micro, qui ouvre l'enregistrement audio (`onRecordAudio`).
struct FeedComposerPlaceholder: View {
    let onCompose: () -> Void
    /// Le micro n'existe que là où un hôte le câble (l'onglet d'une communauté ne le câble pas).
    var onRecordAudio: (() -> Void)? = nil
    var horizontalInset: CGFloat = MeeshySpacing.lg

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            avatar
            promptButton
            recordAudioButton
        }
        .padding(MeeshySpacing.lg)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.xl)
                .fill(theme.surfaceGradient(tint: MeeshyColors.brandPrimaryHex))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xl)
                        .stroke(theme.border(tint: MeeshyColors.brandPrimaryHex, intensity: 0.25), lineWidth: 1)
                )
        )
        .padding(.horizontal, horizontalInset)
    }

    /// Son propre visage devant « Quoi de neuf ? », avec son contour équipé (#10946).
    private var avatar: some View {
        MeeshyAvatar(
            name: getUserDisplayName(AuthManager.shared.currentUser, fallback: "M"),
            context: .custom(40),
            avatarURL: AuthManager.shared.currentUser?.avatar,
            ring: AuthManager.shared.currentUser?.profileDecor?.avatarRing
        )
        .accessibilityHidden(true)
    }

    private var promptButton: some View {
        Button(action: onCompose) {
            HStack {
                Text(String(localized: "feed.compose.subtitle", defaultValue: "Partager quelque chose avec le monde…"))
                    .font(.subheadline)
                    .foregroundStyle(theme.textMuted)
                Spacer()
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.md)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.xl)
                    .fill(theme.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.xl)
                            .stroke(theme.inputBorder, lineWidth: 1)
                    )
            )
        }
        .buttonStyle(PlainButtonStyle())
        .accessibilityLabel(String(localized: "a11y.feed.compose.open", defaultValue: "Partager quelque chose", bundle: .main))
        .accessibilityHint(String(localized: "a11y.feed.compose.open.hint", defaultValue: "Ouvre l'éditeur de publication", bundle: .main))
    }

    /// L'enregistrement audio, le seul effet que le champ n'ouvre pas : un
    /// bouton de verre du kit. Photo, caméra, fichier et position vivent dans
    /// le composer, que le champ ouvre (#21859) — le menu « + » les annonçait
    /// sans les ouvrir.
    @ViewBuilder
    private var recordAudioButton: some View {
        if let onRecordAudio {
            MeeshyGlassButton(
                systemImage: "mic.fill",
                label: String(localized: "feed.attach.audio-recording", defaultValue: "Enregistrement audio"),
                size: .s40,
                tone: .theme,
                action: onRecordAudio
            )
        }
    }
}
