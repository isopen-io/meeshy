import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Partager mon mode de déplacement » dans Moi (#18742) : la coupure GLOBALE (rien n'est montré tant qu'elle n'est
/// pas lue) et le texte clair — ce qui est partagé, à qui, comment l'arrêter.
struct MotionSharingSettingsSection: View {
    let accentColor: String
    @StateObject private var viewModel = MotionSharingSettingsViewModel()

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(
                title: MotionWording.sectionTitle,
                icon: MotionWording.settingsIconName, color: MeeshyColors.tileSkyHex
            )
            SettingsCard(tint: MeeshyColors.tileSkyHex) {
                SettingsRow(
                    icon: MotionWording.settingsIconName,
                    title: MotionWording.globalTitle,
                    subtitle: nil,
                    color: MeeshyColors.tileSkyHex
                ) {
                    if let enabled = viewModel.sharingEnabled {
                        Toggle("", isOn: Binding(
                            get: { enabled },
                            set: { value in Task { await viewModel.setSharing(value) } }
                        ))
                        .labelsHidden()
                        .tint(Color(hex: accentColor))
                        .accessibilityLabel(MotionWording.globalTitle)
                        .accessibilityHint(MotionWording.settingsWhat)
                        .accessibilityIdentifier("motion.share.global")
                    }
                }
                MeeshyNoteList(items: [
                    MeeshyNoteItem(systemImage: "figure.walk", text: MotionWording.settingsWhat),
                    MeeshyNoteItem(systemImage: "person.2", text: MotionWording.settingsWho),
                    MeeshyNoteItem(systemImage: "hand.raised", text: MotionWording.settingsStop),
                ], size: .compact)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.bottom, MeeshySpacing.sm)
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

/// « Partager mon mode de déplacement » sur la fiche d'un Sang, à côté du sommeil : jamais pré-coché, jamais verrouillé ;
/// désactivé, avec la phrase qui le dit, tant que la coupure globale est active.
struct ProfileMotionRow: View {
    @StateObject private var viewModel: ProfileMotionViewModel
    let tint: Color

    init(userId: String, tint: Color = MeeshyColors.indigo500) {
        _viewModel = StateObject(wrappedValue: ProfileMotionViewModel(
            userId: userId, service: MotionService.shared, sharing: .shared
        ))
        self.tint = tint
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear.frame(height: 0).accessibilityHidden(true)
            if let settings = viewModel.settings {
                let isOn = viewModel.canShare && settings.isShared
                MeeshyToggleRow(MotionWording.shareTitle, systemImage: MotionWording.settingsIconName,
                                subtitle: viewModel.canShare ? MotionWording.shareFootnote : MotionWording.shareNeedsGlobal,
                                accessory: .toggle(isOn: isOn), tint: tint) {
                    Task { await viewModel.setShared(!isOn) }
                }
                .disabled(!viewModel.canShare)
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
                .accessibilityIdentifier("motion.share.person")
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
