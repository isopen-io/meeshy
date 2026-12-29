import SwiftUI
import MeeshySDK
import MeeshyUI

struct SecurityConversationLockSection: View {
    @ObservedObject var lockManager: ConversationLockManager
    let onSetup: () -> Void
    let onChange: () -> Void
    let onUnlockAll: () -> Void
    let onRemove: () -> Void
    let onRemoveSearchCode: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    private let lockColor = "F87171"

    var body: some View {
        let hasMasterPIN = lockManager.masterPinConfigured
        let lockedCount = lockManager.protectedConversationIds.count
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.security.locked_conversations", defaultValue: "Conversations verrouillées", bundle: .main), icon: "lock.shield.fill", color: lockColor)
            SettingsSentence(text: String(localized: "settings.security.locked_conversations.summary", defaultValue: "Verrouillez des conversations derrière un code PIN principal.", bundle: .main))

            VStack(spacing: 0) {
                statusRow(hasMasterPIN: hasMasterPIN, lockedCount: lockedCount)

                actionsRow(hasMasterPIN: hasMasterPIN, lockedCount: lockedCount)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.bottom, MeeshySpacing.smPlus)

                if hasMasterPIN {
                    ConversationBiometricUnlockRow(color: lockColor)
                }
            }
            .background(SettingsSectionBackground(tint: lockColor))
            .accessibilityElement(children: .contain)
            .modifier(LockRareActions(isOn: hasMasterPIN, lockedCount: lockedCount,
                                      offersRemoval: lockManager.offersMasterPinRemoval,
                                      offersSearchCodeRemoval: lockManager.asksProtectedCode,
                                      unlockAllTitle: unlockAllTitle, removeTitle: removeTitle,
                                      onUnlockAll: onUnlockAll, onRemove: onRemove, onRemoveSearchCode: onRemoveSearchCode))
        }
    }

    /// Au repos, l'action nominale seule (Configurer, ou Modifier) ; le rare —
    /// tout déverrouiller, supprimer le code — derrière le ⋯ ancré au bout de
    /// la rangée, et dans les actions VoiceOver de la section.
    private func actionsRow(hasMasterPIN: Bool, lockedCount: Int) -> some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            if !hasMasterPIN {
                MeeshyButton(String(localized: "settings.security.configure", defaultValue: "Configurer", bundle: .main),
                             systemImage: "plus.circle.fill", kind: .accent, size: .s36, tint: MeeshyColors.error,
                             action: onSetup)
            } else {
                MeeshyButton(String(localized: "common.edit", defaultValue: "Modifier", bundle: .main),
                             systemImage: "pencil.circle.fill", kind: .tinted, size: .s36, tint: MeeshyColors.error,
                             action: onChange)
                Spacer(minLength: 0)
                if Self.offersMore(lockedCount: lockedCount, offersRemoval: lockManager.offersMasterPinRemoval,
                                   offersSearchCodeRemoval: lockManager.asksProtectedCode) {
                    SettingsMoreMenu(label: SettingsMoreMenu<EmptyView>.defaultLabel, tint: MeeshyColors.error) {
                        rareActions(lockedCount: lockedCount)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Le ⋯ n'existe que s'il a quelque chose à offrir.
    static func offersMore(lockedCount: Int, offersRemoval: Bool, offersSearchCodeRemoval: Bool = false) -> Bool {
        lockedCount > 0 || offersRemoval || offersSearchCodeRemoval
    }

    @ViewBuilder
    private func rareActions(lockedCount: Int) -> some View {
        if lockedCount > 0 {
            Button(action: onUnlockAll) {
                Label(unlockAllTitle, systemImage: "lock.open.fill")
            }
        }
        if lockManager.asksProtectedCode {
            Button(action: onRemoveSearchCode) {
                Label(SecurityLockWords.removeSearchCode, systemImage: "magnifyingglass")
            }
        }
        if lockManager.offersMasterPinRemoval {
            Button(role: .destructive, action: onRemove) {
                Label(removeTitle, systemImage: "trash")
            }
        }
    }

    private var unlockAllTitle: String {
        String(localized: "settings.security.unlock_all", defaultValue: "Déverrouiller tout", bundle: .main)
    }

    private var removeTitle: String {
        String(localized: "common.delete", defaultValue: "Supprimer", bundle: .main)
    }

    private func statusRow(hasMasterPIN: Bool, lockedCount: Int) -> some View {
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

            if hasMasterPIN && lockedCount > 0 {
                Text(SecurityLockWords.locksText(count: lockedCount))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(MeeshyColors.error)
                    .padding(.horizontal, MeeshySpacing.sm)
                    .padding(.vertical, MeeshySpacing.xxs)
                    .background(Capsule().fill(MeeshyColors.error.opacity(MeeshyOpacity.light)))
            }
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
    }
}

/// Les actions rares, offertes à VoiceOver sur la section même : le ⋯ reste
/// atteignable, mais le lecteur d'écran n'a pas à le chercher.
private struct LockRareActions: ViewModifier {
    let isOn: Bool
    let lockedCount: Int
    let offersRemoval: Bool
    let offersSearchCodeRemoval: Bool
    let unlockAllTitle: String
    let removeTitle: String
    let onUnlockAll: () -> Void
    let onRemove: () -> Void
    let onRemoveSearchCode: () -> Void

    func body(content: Content) -> some View {
        content.accessibilityActions {
            if isOn && lockedCount > 0 {
                Button(unlockAllTitle, action: onUnlockAll)
            }
            if isOn && offersSearchCodeRemoval {
                Button(SecurityLockWords.removeSearchCode, action: onRemoveSearchCode)
            }
            if isOn && offersRemoval {
                Button(removeTitle, role: .destructive, action: onRemove)
            }
        }
    }
}
