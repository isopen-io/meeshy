import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le réglage GLOBAL de l'émetteur (#18739) : « Partager mon heure locale avec mes Amis ». Activé par défaut côté
/// passerelle ; le couper efface mon heure chez tous ceux qui la voyaient.
@MainActor
final class LocalTimeSharingSettingsViewModel: ObservableObject {
    @Published private(set) var sharingEnabled: Bool?
    @Published var notice: String?

    private let service: LocalTimeServiceProviding

    nonisolated deinit {}

    init(service: LocalTimeServiceProviding = LocalTimeService.shared) {
        self.service = service
    }

    func load() async {
        guard let settings = try? await service.emitterSettings() else { return }
        sharingEnabled = settings.sharingEnabled
    }

    /// Posé tout de suite, rendu à l'échec.
    func setSharing(_ enabled: Bool) async {
        let previous = sharingEnabled
        sharingEnabled = enabled
        do {
            sharingEnabled = try await service.updateEmitterSettings(sharingEnabled: enabled).sharingEnabled
        } catch {
            sharingEnabled = previous
            notice = LocalTimeWording.saveFailed
        }
    }
}

struct LocalTimeSharingSettingsSection: View {
    let accentColor: String
    @StateObject private var viewModel = LocalTimeSharingSettingsViewModel()
    /// La bascule refusée se dit sous son interrupteur (#25808, règle 4).
    @State private var saveNote: AnchoredOutcomeNote?

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(
                title: LocalTimeWording.sectionTitle,
                icon: LocalTimeWording.iconName, color: MeeshyColors.tileEmeraldHex
            )
            SettingsCard(tint: MeeshyColors.tileEmeraldHex) {
                SettingsRow(
                    icon: LocalTimeWording.iconName,
                    title: LocalTimeWording.globalTitle,
                    subtitle: LocalTimeWording.globalSubtitle,
                    color: MeeshyColors.tileEmeraldHex
                ) {
                    if let enabled = viewModel.sharingEnabled {
                        Toggle("", isOn: Binding(
                            get: { enabled },
                            set: { value in Task { await viewModel.setSharing(value) } }
                        ))
                        .labelsHidden()
                        .tint(Color(hex: accentColor))
                        .accessibilityLabel(LocalTimeWording.globalTitle)
                        .accessibilityIdentifier("localTime.share.global")
                    }
                }
                InlineOutcomeNote(note: $saveNote)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.bottom, saveNote == nil ? 0 : MeeshySpacing.md)
            }
        }
        .task { await viewModel.load() }
        .adaptiveOnChange(of: viewModel.notice) { _, new in
            guard let new else { return }
            saveNote = .failed(new)
            viewModel.notice = nil
        }
    }
}
