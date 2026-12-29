import SwiftUI
import MeeshySDK
import MeeshyUI

/// Au repos, l'écran dit seulement si un code PIN principal existe. Combien de conversations il garde, la biométrie et le
/// reste se lisent derrière lui (`ConversationProtectionSheet`, #26798).
struct SecurityConversationLockSection: View {
    @ObservedObject var lockManager: ConversationLockManager
    let onSetup: () -> Void
    let onManage: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    private let lockColor = "F87171"

    var body: some View {
        let hasMasterPIN = lockManager.masterPinConfigured
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.security.locked_conversations", defaultValue: "Conversations verrouillées", bundle: .main), icon: "lock.shield.fill", color: lockColor)
            SettingsSentence(text: String(localized: "settings.security.locked_conversations.summary", defaultValue: "Verrouillez des conversations derrière un code PIN principal.", bundle: .main))

            VStack(spacing: 0) {
                statusRow(hasMasterPIN: hasMasterPIN)
                action(hasMasterPIN: hasMasterPIN)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.bottom, MeeshySpacing.smPlus)
            }
            .background(SettingsSectionBackground(tint: lockColor))
            .accessibilityElement(children: .contain)
        }
    }

    @ViewBuilder private func action(hasMasterPIN: Bool) -> some View {
        if hasMasterPIN {
            MeeshyButton(String(localized: "settings.security.manage", defaultValue: "Gérer", bundle: .main),
                         systemImage: "slider.horizontal.3", kind: .tinted, size: .s36, tint: MeeshyColors.error,
                         action: onManage)
                .accessibilityIdentifier("settings.security.manage")
        } else {
            MeeshyButton(String(localized: "settings.security.configure", defaultValue: "Configurer", bundle: .main),
                         systemImage: "plus.circle.fill", kind: .accent, size: .s36, tint: MeeshyColors.error,
                         action: onSetup)
        }
    }

    private func statusRow(hasMasterPIN: Bool) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            SecurityFieldIcon("circle.grid.3x3.fill", color: lockColor)

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(String(localized: "settings.security.master_pin", defaultValue: "Code PIN principal", bundle: .main))
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(theme.textMuted)
                Text(hasMasterPIN
                     ? String(localized: "settings.security.configured", defaultValue: "Configuré", bundle: .main)
                     : String(localized: "settings.security.not_configured", defaultValue: "Non configuré", bundle: .main))
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(hasMasterPIN ? MeeshyColors.success : theme.textMuted)
            }

            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
    }
}
