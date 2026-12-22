import SwiftUI
import MeeshySDK
import MeeshyUI

struct SecurityTwoFactorSection: View {
    @ObservedObject var viewModel: TwoFactorViewModel
    let onShowBackupCodes: () -> Void
    let onDisable: () -> Void
    let onEnable: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    private let tfaColor = "6366F1"

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(
                title: title,
                icon: "shield.lefthalf.filled",
                color: tfaColor
            )
            SettingsSentence(text: String(localized: "2fa_section_summary", defaultValue: "Un code en plus du mot de passe à chaque connexion."))

            VStack(spacing: 0) {
                statusRow

                actionsRow
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.bottom, MeeshySpacing.smPlus)

                if viewModel.isEnabled {
                    SettingsSentence(text: String(localized: "settings.security.2fa.backup_codes.summary", defaultValue: "Pour entrer sans votre téléphone ; de nouveaux codes annulent les anciens."))
                        .padding(.horizontal, MeeshySpacing.xsPlus)
                        .padding(.bottom, MeeshySpacing.smPlus)
                }

                if let twoFactorError = viewModel.error {
                    Text(twoFactorError)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(MeeshyColors.error)
                        .padding(.horizontal, MeeshySpacing.mdPlus)
                        .padding(.bottom, MeeshySpacing.smPlus)
                }
            }
            .background(SettingsSectionBackground(tint: tfaColor))
        }
    }

    private var title: String {
        String(localized: "2fa_section_title", defaultValue: "Authentification à deux facteurs")
    }

    private var statusText: String {
        viewModel.isEnabled
            ? String(localized: "2fa_enabled", defaultValue: "Activée")
            : String(localized: "2fa_disabled", defaultValue: "Désactivée")
    }

    /// L'état seul : l'en-tête nomme déjà la 2FA et porte son bouclier, la
    /// rangée ne les redit pas. VoiceOver entend « Authentification à deux
    /// facteurs, activée ».
    private var statusRow: some View {
        HStack(spacing: MeeshySpacing.md) {
            if viewModel.isLoading {
                ProgressView()
                    .scaleEffect(0.7)
            } else {
                Text(statusText)
                    .font(.subheadline.weight(.medium))
                    .foregroundColor(viewModel.isEnabled ? MeeshyColors.success : theme.textMuted)
            }
            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue(viewModel.isLoading ? "" : statusText)
    }

    private var actionsRow: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            if viewModel.isEnabled {
                MeeshyButton(String(localized: "2fa_backup_codes_button", defaultValue: "Codes de secours"),
                             systemImage: "key.fill", kind: .tinted, size: .s36, tint: MeeshyColors.indigo500,
                             action: onShowBackupCodes)
                MeeshyButton(String(localized: "2fa_disable_button", defaultValue: "Désactiver"),
                             systemImage: "shield.slash.fill", kind: .danger, size: .s36, action: onDisable)
            } else {
                MeeshyButton(String(localized: "2fa_enable_button", defaultValue: "Activer la 2FA"),
                             systemImage: "shield.lefthalf.filled.badge.checkmark", kind: .primary, size: .s36,
                             action: onEnable)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
