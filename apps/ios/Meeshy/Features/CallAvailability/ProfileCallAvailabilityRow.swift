import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Lui montrer quand je suis dispo pour un appel » sur la fiche d'un Ami (#18743) : MON partage avec lui. Coché par
/// défaut dès Ami, retirable, jamais verrouillé. Posé tout de suite, rendu à l'échec ; un 503 garde l'interrupteur et se
/// rejoue une fois.
@MainActor
final class ProfileCallAvailabilityViewModel: ObservableObject {

    let userId: String
    @Published private(set) var settings: CallAvailabilityPersonSettings?
    @Published var notice: String?

    private let service: CallAvailabilityServiceProviding

    nonisolated deinit {}

    init(userId: String, service: CallAvailabilityServiceProviding) {
        self.userId = userId
        self.service = service
    }

    var isOn: Bool { settings?.isShared ?? true }

    func load() async {
        guard let served = try? await service.personSettings(userId: userId) else { return }
        settings = served
    }

    func setShared(_ shared: Bool) async {
        let previous = settings
        settings = CallAvailabilityPersonSettings(userId: userId, isShared: shared)
        do {
            settings = try await service.updatePersonSettings(userId: userId, isShared: shared)
        } catch MeeshyError.server(let status, _) where status == 503 {
            await replay(shared)
        } catch {
            settings = previous
            notice = CallAvailabilityWording.saveFailed
        }
    }

    /// 503 : l'interrupteur reste où la personne l'a mis, et l'écriture se rejoue une fois, en silence.
    private func replay(_ shared: Bool) async {
        guard let served = try? await service.updatePersonSettings(userId: userId, isShared: shared) else { return }
        settings = served
    }
}

struct ProfileCallAvailabilityRow: View {
    @StateObject private var viewModel: ProfileCallAvailabilityViewModel
    let tint: Color

    init(userId: String, tint: Color = MeeshyColors.indigo500) {
        _viewModel = StateObject(wrappedValue: ProfileCallAvailabilityViewModel(userId: userId, service: CallAvailabilityService.shared))
        self.tint = tint
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear.frame(height: 0).accessibilityHidden(true)
            if viewModel.settings != nil {
                let isOn = viewModel.isOn
                MeeshyToggleRow(CallAvailabilityWording.shareTitle, systemImage: CallAvailabilityWording.iconName,
                                subtitle: CallAvailabilityWording.shareFootnote,
                                accessory: .toggle(isOn: isOn), tint: tint) {
                    Task { await viewModel.setShared(!isOn) }
                }
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
                .accessibilityIdentifier("callAvailability.share.person")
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
