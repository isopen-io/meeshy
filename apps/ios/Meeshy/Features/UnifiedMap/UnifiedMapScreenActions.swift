import Combine
import Foundation
import MeeshySDK

/// Une feuille que la carte unifiée présente par-dessus elle.
enum UnifiedMapScreenSheet: Identifiable, Equatable {
    case shareMine([ShareMyLocationRecipient], door: UnifiedMapSharingDoor? = nil)
    case history(userId: String, name: String)
    /// Les réglages de ma position : ce qui part avec elle (batterie, mouvement, chute…), à la place, sans quitter la
    /// carte (#21561).
    case settings
    /// La fiche d'un ami dont je connais la dernière position (#24949).
    case known(userId: String)
    /// La fiche du lieu partagé que la carte montre (#24950).
    case place

    var id: String {
        switch self {
        case .settings: return "settings"
        case .place: return "place"
        case .known(let userId): return "known-" + userId
        case .shareMine(let recipients, _): return "share-" + recipients.map(\.userId).joined(separator: ",")
        case .history(let userId, _): return "history-" + userId
        }
    }
}

/// CEUX QUE LA FEUILLE DE PARTAGE PROPOSE DEPUIS LA CAPSULE « N personnes voient ta position » : celles qui me voient,
/// qu'elles soient sur la carte ou non (qui me voit ne me partage pas forcément sa position). Personne ne me voit :
/// les personnes de la carte, comme « Partager ma position ». Qui me voit hors de la carte se nomme par l'annuaire de
/// mes cercles (nom, avatar, cercle) ; « Quelqu'un » ne reste qu'à qui l'annuaire ne connaît pas (#21560).
enum UnifiedMapViewerRecipients {
    static func make(viewerIds: [String], pins: [SharedLocationPin], ended: [SharedLocationEndedPin],
                     someone: String, directory: [String: CirclePerson] = [:],
                     circle: (String) -> RelationLevel? = { _ in nil }) -> [ShareMyLocationRecipient] {
        let located = pins.map {
            ShareMyLocationRecipient(userId: $0.id, name: $0.name, circle: $0.circle, avatarURL: $0.avatarURL)
        }
        guard !viewerIds.isEmpty else { return located }
        let finished = ended.map {
            ShareMyLocationRecipient(userId: $0.id, name: $0.name, circle: $0.circle, avatarURL: $0.avatarURL)
        }
        let known = Dictionary((finished + located).map { ($0.userId, $0) }, uniquingKeysWith: { _, onMap in onMap })
        return viewerIds.map { id in
            known[id] ?? directory[id].map { person in
                ShareMyLocationRecipient(userId: id, name: person.name, circle: circle(id), avatarURL: person.avatarURL,
                                         username: person.username)
            } ?? ShareMyLocationRecipient(userId: id, name: someone, circle: circle(id))
        }
    }
}

/// QUI « GÉRER » PROPOSE : ceux que la carte offre déjà (qui me voient, ou les personnes de la carte), puis TOUS mes
/// cercles d'Ami au Sang, du plus proche au plus lointain, nommés par l'annuaire — une seule fois chacun, et jamais une
/// feuille sans personne à choisir (#21559). Que quelqu'un me voie ne retire plus mes amis de la feuille (#25032).
enum UnifiedMapShareCandidates {
    static let floor = RelationLevel.friend

    static func make(recipients: [ShareMyLocationRecipient], links: [RelationLink],
                     directory: [String: CirclePerson]) -> [ShareMyLocationRecipient] {
        let offered = Set(recipients.map { $0.userId.lowercased() })
        let kept: [RelationLink] = links.filter { $0.effectiveLevel >= floor && !offered.contains($0.userId.lowercased()) }
        let circles: [ShareMyLocationRecipient] = kept.compactMap { link in
            directory[link.userId].map { person in
                ShareMyLocationRecipient(userId: link.userId, name: person.name, circle: link.effectiveLevel,
                                         avatarURL: person.avatarURL, username: person.username)
            }
        }
        return recipients + circles.sorted(by: closerFirst)
    }

    private static func closerFirst(_ lhs: ShareMyLocationRecipient, _ rhs: ShareMyLocationRecipient) -> Bool {
        let left: RelationLevel = lhs.circle ?? .public
        let right: RelationLevel = rhs.circle ?? .public
        guard left == right else { return left > right }
        return lhs.name < rhs.name
    }
}

/// PAR OÙ J'ENTRE DANS LA FEUILLE DE PARTAGE (#25032) : « Gérer » ouvre tout le monde — mes amis, et la plateforme par
/// la recherche ; l'œil ouvre ceux qui me voient déjà, où « Arrêter » est à un geste.
enum UnifiedMapSharingDoor: Equatable {
    case manage
    case viewers

    var tab: ShareMyLocationTab {
        switch self {
        case .manage: return .all
        case .viewers: return .seeing
        }
    }

    var searchesPlatform: Bool { self == .manage }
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
    /// Ouvre la story d'une personne (#21406) ; `nil` hors d'une racine qui sait la présenter.
    private var viewStory: ((String) -> Void)?
    private let reach: PersonMapReach
    private let asker: BatteryAsking
    private let locationAsker: LocationAsking

    nonisolated deinit {}

    init(reach: PersonMapReach = .live, asker: BatteryAsking? = nil, locationAsker: LocationAsking? = nil) {
        self.reach = reach
        self.asker = asker ?? BatteryAskCenter.live
        self.locationAsker = locationAsker ?? LocationAskCenter.live
    }

    /// Ma position exacte est-elle partie chez elle ? La fiche n'offre « Retirer ma position » que dans ce cas.
    func hasSentMine(to personId: String) -> Bool {
        locationAsker.hasSentMine(to: personId)
    }

    /// L'écran se présente : ses sources, sa manière de partir, et ce que « autoriser ma position » déclenche.
    func bind(model: UnifiedMapViewModel, asks: SharedLocationAskCenter, entryReach: UnifiedMapEntryReach?,
              isPresented: Bool, leave: @escaping () -> Void, located: @escaping () -> Void,
              viewStory: ((String) -> Void)? = nil) {
        self.model = model
        self.asks = asks
        self.entryReach = entryReach
        self.isPresented = isPresented
        self.leave = leave
        self.located = located
        self.viewStory = viewStory
    }

    func handlers(for personId: String) -> UnifiedMapCardHandlers {
        UnifiedMapCardHandlers(
            onCall: leaving(onCall(personId)),
            onWrite: leaving(onWrite(personId)),
            onOverflow: { [weak self] item in self?.overflow(item, for: personId) },
            onAuthorizeLocation: { [weak self] in self?.located() },
            onViewStory: leaving(viewStory.map { open in { open(personId) } }),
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
        case .shareMine:
            shareMine(with: [personId])
        case .askExtend:
            ask(personId, kind: .extend)
        case .history:
            sheet = .history(userId: personId, name: model?.people.pin(for: personId)?.name ?? "")
        case .pullBattery:
            pullBattery(of: personId)
        case .askWhere:
            let asker = locationAsker
            Task { await LocationAskGestures.ask(personId, asker: asker) }
        case .askWellbeing:
            Task { await RelationCheckGestures.ask(personId, kind: .wellbeing) }
        case .askCall:
            Task { await RelationCheckGestures.ask(personId, kind: .call) }
        case .withdrawMine:
            let asker = locationAsker
            Task { await LocationAskGestures.withdraw(personId, asker: asker) }
        }
    }

    private func pullBattery(of personId: String) {
        let asker = asker
        Task {
            switch await asker.ask(userId: personId) {
            case .asked, .tooSoon:
                FeedbackToastManager.shared.showSuccess(BatteryAskWording.requested)
            case .forbidden, .rateLimited, .failed:
                FeedbackToastManager.shared.showError(UnifiedMapScreenCopy.batteryNotAsked)
            }
        }
    }
}
