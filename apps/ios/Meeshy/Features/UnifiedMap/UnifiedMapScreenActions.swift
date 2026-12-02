import Combine
import Foundation
import MeeshySDK

/// Une feuille que la carte unifiée présente par-dessus elle.
enum UnifiedMapScreenSheet: Identifiable, Equatable {
    case shareMine([ShareMyLocationRecipient])
    case history(userId: String, name: String)

    var id: String {
        switch self {
        case .shareMine(let recipients): return "share-" + recipients.map(\.userId).joined(separator: ",")
        case .history(let userId, _): return "history-" + userId
        }
    }
}

/// CEUX QUE LA FEUILLE DE PARTAGE PROPOSE DEPUIS LA CAPSULE « N personnes voient ta position » : celles qui me voient,
/// qu'elles soient sur la carte ou non (qui me voit ne me partage pas forcément sa position). Personne ne me voit :
/// les personnes de la carte, comme « Partager ma position ».
enum UnifiedMapViewerRecipients {
    static func make(viewerIds: [String], pins: [SharedLocationPin], ended: [SharedLocationEndedPin],
                     someone: String) -> [ShareMyLocationRecipient] {
        let located = pins.map {
            ShareMyLocationRecipient(userId: $0.id, name: $0.name, circle: $0.circle, avatarURL: $0.avatarURL)
        }
        guard !viewerIds.isEmpty else { return located }
        let finished = ended.map {
            ShareMyLocationRecipient(userId: $0.id, name: $0.name, circle: $0.circle, avatarURL: $0.avatarURL)
        }
        let known = Dictionary((finished + located).map { ($0.userId, $0) }, uniquingKeysWith: { _, onMap in onMap })
        return viewerIds.map { known[$0] ?? ShareMyLocationRecipient(userId: $0, name: someone, circle: nil) }
    }
}

/// De quoi joindre la personne d'entrée quand l'hôte le fournit (la fiche) ; les autres passent par `PersonMapReach`.
struct UnifiedMapEntryReach {
    let userId: String
    let onWrite: (() -> Void)?
    let onCall: (() -> Void)?
}

/// LES GESTES DE L'ÉCRAN (#21326), tenus par UN objet stable : les fiches ne comparent pas leurs gestes, donc chaque
/// geste capture cet objet et relit l'état AU MOMENT du toucher. Rien n'est doublé : joindre passe par
/// `PersonMapReach`, partager par `ShareMyLocationSheet`, l'historique par `BloodLocationScreen`, redemander par
/// `SharedLocationAskCenter`, le relevé de batterie par `BatteryService`, l'itinéraire par Plans.
@MainActor
final class UnifiedMapScreenActions: ObservableObject {
    @Published var sheet: UnifiedMapScreenSheet?

    private weak var model: UnifiedMapViewModel?
    private var asks: SharedLocationAskCenter?
    private var entryReach: UnifiedMapEntryReach?
    private var isPresented = false
    private var leave: () -> Void = {}
    private var located: () -> Void = {}
    private let reach: PersonMapReach
    private let battery: BatteryServiceProviding

    nonisolated deinit {}

    init(reach: PersonMapReach = .live, battery: BatteryServiceProviding = BatteryService.shared) {
        self.reach = reach
        self.battery = battery
    }

    /// L'écran se présente : ses sources, sa manière de partir, et ce que « autoriser ma position » déclenche.
    func bind(model: UnifiedMapViewModel, asks: SharedLocationAskCenter, entryReach: UnifiedMapEntryReach?,
              isPresented: Bool, leave: @escaping () -> Void, located: @escaping () -> Void) {
        self.model = model
        self.asks = asks
        self.entryReach = entryReach
        self.isPresented = isPresented
        self.leave = leave
        self.located = located
    }

    func handlers(for personId: String) -> UnifiedMapCardHandlers {
        UnifiedMapCardHandlers(
            onCall: leaving(onCall(personId)),
            onWrite: leaving(onWrite(personId)),
            onOverflow: { [weak self] item in self?.overflow(item, for: personId) },
            onAuthorizeLocation: { [weak self] in self?.located() },
            onViewStory: nil,
            onStep: { [weak self] direction in self?.model?.step(direction) }
        )
    }

    /// Une action qui mène hors de la carte : une carte présentée part d'abord.
    func leaving(_ action: (() -> Void)?) -> (() -> Void)? {
        guard let action else { return nil }
        return { [weak self] in
            guard let self else { return }
            UnifiedMapLeaving.wrap(action, isPresented: self.isPresented, leave: self.leave)?()
        }
    }

    func shareMine(with personIds: [String]) {
        let pins = model?.people.pins ?? []
        let chosen = personIds.isEmpty ? pins : pins.filter { personIds.contains($0.id) }
        sheet = .shareMine(chosen.map {
            ShareMyLocationRecipient(userId: $0.id, name: $0.name, circle: $0.circle, avatarURL: $0.avatarURL)
        })
    }

    func ask(_ personId: String, kind: SharedLocationRequestKind) {
        guard let asks else { return }
        Task {
            let feedback = await asks.ask(personId, kind: kind)
            SharedLocationAskWording.show(feedback)
        }
    }

    private func onWrite(_ personId: String) -> (() -> Void)? {
        if let entryReach, entryReach.userId == personId { return entryReach.onWrite }
        return reach.onWrite(userId: personId)
    }

    private func onCall(_ personId: String) -> (() -> Void)? {
        if let entryReach, entryReach.userId == personId { return entryReach.onCall }
        return reach.onCall(userId: personId, displayName: model?.people.pin(for: personId)?.name ?? "")
    }

    private func overflow(_ item: UnifiedMapCardOverflow, for personId: String) {
        switch item {
        case .directions:
            guard let pin = model?.people.pin(for: personId) else { return }
            PersonLocationMapScreen.openDirections(to: pin)
        case .shareMine:
            shareMine(with: [personId])
        case .askExtend:
            ask(personId, kind: .extend)
        case .history:
            sheet = .history(userId: personId, name: model?.people.pin(for: personId)?.name ?? "")
        case .pullBattery:
            pullBattery(of: personId)
        }
    }

    private func pullBattery(of personId: String) {
        let battery = battery
        Task {
            switch await battery.pull(userId: personId) {
            case .requested, .tooSoon:
                FeedbackToastManager.shared.showSuccess(BatteryProfileWording.pullRequested)
            case .forbidden, .rateLimited, .failed:
                FeedbackToastManager.shared.showError(UnifiedMapScreenCopy.batteryNotAsked)
            }
        }
    }
}
