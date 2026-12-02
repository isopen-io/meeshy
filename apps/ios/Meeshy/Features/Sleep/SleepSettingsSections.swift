import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Partager mon sommeil » dans Moi (#18740) : l'interrupteur de l'accord GLOBAL, jamais coché par défaut (rien n'est
/// montré tant que l'accord n'est pas lu), le texte clair — ce qui part, à qui, comment le retirer —, puis, l'accord
/// donné, la correction à la main « Je dors » / « Je suis réveillé·e ».
struct SleepConsentSettingsSection: View {
    let accentColor: String
    @StateObject private var viewModel = SleepConsentSettingsViewModel()

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(
                title: SleepWording.sectionTitle,
                icon: SleepWording.settingsIconName, color: MeeshyColors.tileAmethystHex
            )
            SettingsCard(tint: MeeshyColors.tileAmethystHex) {
                SettingsRow(
                    icon: SleepWording.settingsIconName,
                    title: SleepWording.globalTitle,
                    subtitle: nil,
                    color: MeeshyColors.tileAmethystHex
                ) {
                    if viewModel.settings != nil {
                        Toggle("", isOn: Binding(
                            get: { viewModel.isConsented },
                            set: { value in Task { await viewModel.setConsent(value) } }
                        ))
                        .labelsHidden()
                        .tint(Color(hex: accentColor))
                        .accessibilityLabel(SleepWording.globalTitle)
                        .accessibilityHint(SleepWording.consentWhat)
                        .accessibilityIdentifier("sleep.consent.toggle")
                    }
                }
                MeeshyNoteList(items: [
                    MeeshyNoteItem(systemImage: "moon.zzz", text: SleepWording.consentWhat),
                    MeeshyNoteItem(systemImage: "person.2", text: SleepWording.consentWho),
                    MeeshyNoteItem(systemImage: "hand.raised", text: SleepWording.consentWithdraw),
                ], size: .compact)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.bottom, MeeshySpacing.sm)
                if viewModel.isConsented {
                    SleepManualRow(selected: viewModel.manualState, tint: Color(hex: accentColor)) { state in
                        Task { await viewModel.report(state) }
                    }
                }
            }
        }
        .task { await viewModel.load() }
        .adaptiveOnChange(of: viewModel.notice) { _, new in
            guard let new else { return }
            FeedbackToastManager.shared.showError(new)
            viewModel.notice = nil
        }
    }
}

/// « Corriger maintenant » : deux boutons de 44 pt au moins, le choix posé tout de suite.
private struct SleepManualRow: View {
    let selected: SleepStateValue?
    let tint: Color
    let report: (SleepStateValue) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(SleepWording.manualTitle)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(SleepStateValue.allCases, id: \.self) { state in
                    button(for: state)
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.bottom, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sleep.manual")
    }

    private func button(for state: SleepStateValue) -> some View {
        let isSelected = selected == state
        return Button { report(state) } label: {
            Label(SleepWording.manualLabel(state), systemImage: SleepWording.iconName(for: state))
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
        }
        .buttonStyle(.bordered)
        .tint(isSelected ? tint : Color.secondary)
        .accessibilityLabel(SleepWording.manualLabel(state))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("sleep.manual.\(state.rawValue)")
    }
}

/// « Partager mon sommeil » sur la fiche d'une personne, dès Proche : fermé tant que je ne l'ouvre pas ; désactivé, avec
/// la phrase qui le dit, tant que l'accord global manque.
struct ProfileSleepRow: View {
    @StateObject private var viewModel: ProfileSleepViewModel
    let tint: Color

    init(userId: String, tint: Color = MeeshyColors.indigo500) {
        _viewModel = StateObject(wrappedValue: ProfileSleepViewModel(
            userId: userId, service: SleepService.shared, consent: .shared
        ))
        self.tint = tint
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear.frame(height: 0).accessibilityHidden(true)
            if let settings = viewModel.settings {
                let isOn = viewModel.canShare && settings.isShared
                MeeshyToggleRow(SleepWording.shareTitle, systemImage: SleepWording.settingsIconName,
                                subtitle: viewModel.canShare ? SleepWording.shareFootnote : SleepWording.shareNeedsConsent,
                                accessory: .toggle(isOn: isOn), tint: tint) {
                    Task { await viewModel.setShared(!isOn) }
                }
                .disabled(!viewModel.canShare)
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
                .accessibilityIdentifier("sleep.share.person")
            }
        }
        .task(id: viewModel.userId) { await viewModel.load() }
        .adaptiveOnChange(of: viewModel.notice) { _, new in
            guard let new else { return }
            FeedbackToastManager.shared.showError(new)
            viewModel.notice = nil
        }
    }
}
