import Combine
import Foundation
import MeeshySDK

/// « Partager mes pas du jour », dans Moi (#18750) : l'ACCORD explicite, et rien d'autre — aucun geste, aucune annonce.
///
/// - L'interrupteur n'est JAMAIS coché d'avance ; le cocher ouvre le texte d'accord, et seul « J'accepte » enregistre
///   l'accord sur la version LUE (`currentVersion`). Un accord sur un texte périmé se redemande. Sous 15 ans, la
///   passerelle refuse (`minor`) : l'interrupteur se grise et une phrase le dit.
/// - L'accord enregistré est remis au centre (`consentChanged`) : c'est LUI, et lui seul, qui demande alors
///   l'autorisation « Mouvements et forme » et lit les pas du jour.
/// - Décocher retire l'accord : plus rien ne se lit ni ne part, et les pas s'effacent chez les Sangs. Un 503 au retrait
///   veut dire que l'accord est DÉJÀ effacé : le retrait se rejoue une fois, l'interrupteur reste à « non ».
@MainActor
final class DailyActivitySettingsViewModel: ObservableObject {
    @Published private(set) var settings: DailyActivityConsentSettings?
    @Published private(set) var isMinor = false
    @Published var isConsentSheetPresented = false
    @Published var notice: String?

    private let service: DailyActivityServiceProviding
    private let consentChanged: (DailyActivityConsentSettings) -> Void

    nonisolated deinit {}

    /// Les dépendances viennent de la vue qui le crée (`DailyActivitySettingsSection`) : aucun singleton nommé ici.
    init(service: DailyActivityServiceProviding, consentChanged: @escaping (DailyActivityConsentSettings) -> Void) {
        self.service = service
        self.consentChanged = consentChanged
    }

    var isConsented: Bool { settings?.isConsented ?? false }

    /// Un accord donné sur un texte qui n'est plus en vigueur : il se relit avant de valoir.
    var needsReconsent: Bool { settings?.isStale ?? false }

    func load() async {
        guard let served = try? await service.consentSettings() else { return }
        settings = served
    }

    /// Le geste sur l'interrupteur : cocher ouvre le texte d'accord, décocher retire l'accord.
    func toggle(_ on: Bool) async {
        guard on else { return await withdraw() }
        guard !isMinor else {
            notice = DailyActivityWording.consentMinor
            return
        }
        isConsentSheetPresented = true
    }

    /// « J'accepte », sur la version lue à l'écran.
    func accept() async {
        isConsentSheetPresented = false
        guard let version = settings?.currentVersion else { return }
        switch await service.updateConsent(.consent(version: version)) {
        case .saved(let saved):
            settle(saved)
        case .minor:
            isMinor = true
            notice = DailyActivityWording.consentMinor
        case .staleVersion:
            await load()
            notice = DailyActivityWording.consentStale
        case .busy, .failed:
            notice = DailyActivityWording.saveFailed
        }
    }

    func cancelConsent() {
        isConsentSheetPresented = false
    }

    private func withdraw() async {
        let previous = settings
        if let current = settings {
            settings = DailyActivityConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: current.currentVersion)
        }
        switch await service.updateConsent(.withdraw) {
        case .saved(let saved):
            settle(saved)
        case .busy:
            if let withdrawn = settings { consentChanged(withdrawn) }
            guard case .saved(let saved) = await service.updateConsent(.withdraw) else {
                notice = DailyActivityWording.saveFailed
                return
            }
            settle(saved)
        case .minor, .staleVersion, .failed:
            settings = previous
            notice = DailyActivityWording.saveFailed
        }
    }

    private func settle(_ saved: DailyActivityConsentSettings) {
        settings = saved
        consentChanged(saved)
    }
}
