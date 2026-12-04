import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// « Prévenir mes Sangs si je ne me sens pas bien », dans Moi (#18749) : l'ACCORD explicite et le GESTE.
///
/// - L'interrupteur n'est JAMAIS coché d'avance ; le cocher ouvre le texte d'accord, et seul « J'accepte » enregistre
///   l'accord sur la version LUE (`currentVersion`). Un accord sur un texte périmé se redemande. Sous 15 ans, la
///   passerelle refuse (`minor`) : l'interrupteur se retire et une phrase le dit.
/// - Le geste tient en UN toucher, sans texte : posé tout de suite, rendu à l'échec avec un toast. Sans accord, il ouvre
///   l'accord, puis prévient les Sangs dès l'accord donné — l'intention de la personne n'est pas perdue en chemin.
/// - Décocher retire l'accord : la collecte s'arrête et le signal en cours s'efface chez les Sangs. Un 503 au retrait
///   veut dire que l'accord est DÉJÀ effacé : le retrait se rejoue une fois, l'interrupteur reste à « non ».
@MainActor
final class UnwellSettingsViewModel: ObservableObject {
    @Published private(set) var settings: UnwellConsentSettings?
    @Published private(set) var isMinor = false
    @Published private(set) var declaration: UnwellOwnDeclaration?
    @Published private(set) var isWorking = false
    @Published var isConsentSheetPresented = false
    @Published var notice: String?

    private let service: UnwellServiceProviding
    private let center: UnwellCenter
    /// Le geste a été touché sans accord : il part dès que l'accord est donné.
    private var declaresAfterConsent = false
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    /// Les dépendances viennent de la vue qui le crée (`UnwellSettingsSection`) : aucun singleton nommé ici.
    init(service: UnwellServiceProviding, center: UnwellCenter) {
        self.service = service
        self.center = center
        center.$ownDeclaration
            .removeDuplicates()
            .sink { [weak self] next in self?.declaration = next }
            .store(in: &cancellables)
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
        presentConsent(thenDeclare: false)
    }

    /// « J'accepte », sur la version lue à l'écran.
    func accept() async {
        isConsentSheetPresented = false
        let declares = declaresAfterConsent
        declaresAfterConsent = false
        guard let version = settings?.currentVersion else { return }
        switch await service.updateConsent(.consent(version: version)) {
        case .saved(let saved):
            settings = saved
            if declares, saved.isConsented { await declare() }
        case .minor:
            isMinor = true
            notice = UnwellWording.consentMinor
        case .staleVersion:
            await load()
            notice = UnwellWording.consentStale
        case .busy, .failed:
            notice = UnwellWording.saveFailed
        }
    }

    func cancelConsent() {
        isConsentSheetPresented = false
        declaresAfterConsent = false
    }

    /// « Je ne me sens pas bien ». Sans accord en vigueur, l'accord s'ouvre d'abord.
    func declare() async {
        guard !isWorking else { return }
        guard settings == nil || isConsented else { return presentConsent(thenDeclare: true) }
        isWorking = true
        defer { isWorking = false }
        switch await center.declare() {
        case .declared:
            HapticFeedback.success()
        case .consentRequired:
            await load()
            presentConsent(thenDeclare: true)
        case .busy, .failed:
            notice = UnwellWording.declareFailed
        }
    }

    /// « Ça va mieux ».
    func feelBetter() async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        guard case .cleared = await center.feelBetter() else {
            notice = UnwellWording.clearFailed
            return
        }
    }

    private func presentConsent(thenDeclare: Bool) {
        guard !isMinor else {
            notice = UnwellWording.consentMinor
            return
        }
        declaresAfterConsent = thenDeclare
        isConsentSheetPresented = true
    }

    private func withdraw() async {
        let previous = settings
        if let current = settings {
            settings = UnwellConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: current.currentVersion)
        }
        switch await service.updateConsent(.withdraw) {
        case .saved(let saved):
            settings = saved
            center.forgetOwnDeclaration()
        case .busy:
            center.forgetOwnDeclaration()
            guard case .saved(let saved) = await service.updateConsent(.withdraw) else {
                notice = UnwellWording.saveFailed
                return
            }
            settings = saved
        case .minor, .staleVersion, .failed:
            settings = previous
            notice = UnwellWording.saveFailed
        }
    }
}
