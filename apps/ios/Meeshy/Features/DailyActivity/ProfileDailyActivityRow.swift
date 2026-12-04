import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Partager mes pas du jour avec {nom} » sur la fiche d'un Sang (#18750) : MON partage avec lui. Coché par défaut
/// une fois mon accord global donné, retirable ; désactivé, avec la phrase qui le dit, tant que l'accord ne l'est pas.
/// Ce qui s'affiche se lit aux deux réponses du serveur : le réglage de la paire et mon accord. Posé tout de suite,
/// rendu à l'échec.
@MainActor
final class ProfileDailyActivityViewModel: ObservableObject {

    let userId: String
    @Published private(set) var settings: DailyActivityPersonSettings?
    @Published private(set) var isConsented = false
    @Published var notice: String?

    private let service: DailyActivityServiceProviding

    nonisolated deinit {}

    init(userId: String, service: DailyActivityServiceProviding) {
        self.userId = userId
        self.service = service
    }

    /// Sans accord global, ce Sang ne voit rien, quel que soit le réglage de la paire.
    var isOn: Bool { isConsented && settings?.isShared == true }

    func load() async {
        async let person = try? service.personSettings(userId: userId)
        async let consent = try? service.consentSettings()
        let (served, consentSettings) = await (person, consent)
        if let consentSettings { isConsented = consentSettings.isConsented }
        if let served { settings = served }
    }

    func setShared(_ shared: Bool) async {
        guard isConsented else { return }
        let previous = settings
        settings = DailyActivityPersonSettings(userId: userId, isShared: shared, lockedByLevel: previous?.lockedByLevel)
        do {
            settings = try await service.updatePersonSettings(userId: userId, isShared: shared)
        } catch MeeshyError.server(let status, _) where status == 503 {
            await replay(shared)
        } catch {
            settings = previous
            notice = DailyActivityWording.saveFailed
        }
    }

    /// 503 `ACTIVITY_BUSY` : le réglage est DÉJÀ écrit côté serveur. L'interrupteur reste où la personne l'a mis, et
    /// l'écriture se rejoue une fois, en silence.
    private func replay(_ shared: Bool) async {
        guard let served = try? await service.updatePersonSettings(userId: userId, isShared: shared) else { return }
        settings = served
    }
}

struct ProfileDailyActivityRow: View {
    @StateObject private var viewModel: ProfileDailyActivityViewModel
    let name: String?
    let tint: Color

    init(userId: String, name: String?, tint: Color = MeeshyColors.indigo500) {
        _viewModel = StateObject(wrappedValue: ProfileDailyActivityViewModel(userId: userId, service: DailyActivityService.shared))
        self.name = name
        self.tint = tint
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear.frame(height: 0).accessibilityHidden(true)
            if viewModel.settings != nil {
                let isOn = viewModel.isOn
                MeeshyToggleRow(DailyActivityWording.shareTitle(name: name), systemImage: DailyActivityWording.iconName,
                                subtitle: viewModel.isConsented ? DailyActivityWording.shareFootnote : DailyActivityWording.shareNeedsConsent,
                                accessory: .toggle(isOn: isOn), tint: tint) {
                    Task { await viewModel.setShared(!isOn) }
                }
                .disabled(!viewModel.isConsented)
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
                .accessibilityIdentifier("dailyActivity.share.person")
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
