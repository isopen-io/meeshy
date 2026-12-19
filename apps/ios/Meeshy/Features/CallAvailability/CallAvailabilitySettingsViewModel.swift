import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// « Dispo pour un appel », dans Moi (#18743) : deux choix d'un toucher — « 1 heure », « Ce soir » —, puis, une fois
/// posé, « Dispo jusqu'à 18:30 » et « Plus dispo ». Aucun accord global : le geste vaut accord. Chaque geste est posé
/// tout de suite par le centre et rendu à l'échec, avec un toast. Le statut se relit au chargement (un autre appareil
/// a pu le poser ou l'éteindre).
@MainActor
final class CallAvailabilitySettingsViewModel: ObservableObject {
    @Published private(set) var window: CallAvailabilityWindow?
    @Published private(set) var isWorking = false
    @Published var notice: String?

    private let center: CallAvailabilityCenter
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    /// Le centre vient de la vue qui le crée (`CallAvailabilitySettingsSection`) : aucun singleton nommé ici.
    init(center: CallAvailabilityCenter) {
        self.center = center
        center.$own
            .removeDuplicates()
            .sink { [weak self] next in self?.window = next }
            .store(in: &cancellables)
    }

    func load() async {
        await center.refreshOwn()
    }

    func choose(_ duration: CallAvailabilityDuration) async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        guard case .set = await center.set(duration) else {
            notice = CallAvailabilityWording.setFailed
            return
        }
        HapticFeedback.success()
    }

    func end() async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        guard case .cleared = await center.end() else {
            notice = CallAvailabilityWording.endFailed
            return
        }
    }
}
