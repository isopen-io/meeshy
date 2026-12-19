import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// Ce qui se règle d'un mot sur la fiche (#21325). Les décisions encore ouvertes du porteur vivent ici.
nonisolated enum UnifiedMapCardLaw {
    /// Les actions posées sous le pouce ; ce qui est offert sans y figurer passe derrière ⋯ (proposition de la
    /// planche, #21334).
    static let visibleActions: [UnifiedMapPersonAction] = [.call, .write, .talkie, .bring]
}

/// Un bouton de la rangée du bas (#24114) : l'itinéraire — libellé par la distance —, ou, sans ma position, l'invite à
/// l'autoriser à sa place ; puis les actions sous le pouce.
nonisolated enum UnifiedMapCardButton: Hashable, Sendable {
    case directions
    case authorizeDistance
    case action(UnifiedMapPersonAction)
}

/// Ce que la ligne d'âge porte APRÈS la date du relevé (#24114) : le temps restant du partage, l'heure d'arrivée
/// (#24806), puis le déplacement et l'écoute. Chacun n'existe que servi.
nonisolated enum UnifiedMapCardLineSignal: Equatable, Sendable {
    case remaining(SharedLocationWindow)
    case arrival(SharedLocationShownArrival)
    case motion(SharedLocationMotion)
    case listening(AvatarListening)
}

/// Ce qui vit derrière ⋯, dans l'ordre du menu.
nonisolated enum UnifiedMapCardOverflow: String, CaseIterable, Sendable {
    case shareMine, askExtend, askWhere, history, pullBattery, withdrawMine
}

/// Ce que l'hôte tient de SERVI sur une personne, en valeurs : la fiche ne lit aucun centre.
struct UnifiedMapCardServed: Equatable {
    var battery: BatteryReaderState? = nil
    var listening: AvatarListening? = nil
    /// Ma position part d'office vers elle (Sangs verrouillés) : « Partager la mienne » n'a pas lieu d'être.
    var sharesMineByDefault = false
    var canAskExtend = false
    var hasAskedExtend = false
    /// Ma position exacte est partie chez elle (« Tu es où ? », #23175) : « Retirer ma position » a un objet.
    var sentMine = false
}

/// LA FICHE D'UNE PERSONNE SUR LA CARTE UNIFIÉE (#21325, vues A2 à A4). Elle ne dit que ce qui est servi, et jamais
/// plus que ce que la loi d'accès (`RelationFeature.minimumLevel`) ouvre au cercle servi : ce qui est fermé est absent.
struct UnifiedMapPersonCardModel: Identifiable, Equatable {
    let id: String
    let name: String
    let circle: RelationLevel?
    let precision: SharedLocationPrecision
    let place: String?
    let updatedAt: Date
    let deadline: Date
    let distance: UnifiedMapDistance
    /// Où mène « Itinéraire » : la position telle qu'elle est servie.
    let destination: DirectionsDestination
    let listening: AvatarListening?
    let actions: [UnifiedMapPersonAction]
    /// Offertes, mais hors de `UnifiedMapCardLaw.visibleActions` : derrière ⋯.
    let moreActions: [UnifiedMapPersonAction]
    let overflow: [UnifiedMapCardOverflow]
    let hasAskedExtend: Bool
    private let motion: SharedLocationMotion?
    private let arrival: SharedLocationArrival?
    private let battery: BatteryReaderState?

    static func make(pin: SharedLocationPin, place: String?, me: UnifiedMapPoint?, isOffline: Bool,
                     served: UnifiedMapCardServed) -> UnifiedMapPersonCardModel {
        let offered = UnifiedMapPersonActions.offered(circle: pin.circle, isOffline: isOffline, bringIsAvailable: true)
        let parts = split(offered, visible: UnifiedMapCardLaw.visibleActions)
        return UnifiedMapPersonCardModel(
            id: pin.id, name: pin.name, circle: pin.circle, precision: pin.precision, place: place,
            updatedAt: pin.updatedAt, deadline: pin.deadline,
            distance: UnifiedMapDistance.resolve(
                from: me, to: UnifiedMapPoint(latitude: pin.latitude, longitude: pin.longitude), precision: pin.precision),
            destination: DirectionsDestination(latitude: pin.latitude, longitude: pin.longitude, name: pin.name),
            listening: opens(.listeningCategory, for: pin.circle) ? served.listening : nil,
            actions: parts.visible, moreActions: parts.more,
            overflow: overflow(circle: pin.circle, isOffline: isOffline, served: served),
            hasAskedExtend: served.hasAskedExtend,
            motion: pin.motion,
            arrival: pin.arrival,
            battery: opens(.deviceBattery, for: pin.circle) ? served.battery : nil)
    }

    /// Les fiches de la rangée, dans l'ordre du rail ; une personne sans position servie n'a pas de fiche.
    static func row(rail: [String], pins: [SharedLocationPin], place: (SharedLocationPin) -> String?,
                    me: UnifiedMapPoint?, isOffline: Bool,
                    served: (String) -> UnifiedMapCardServed) -> [UnifiedMapPersonCardModel] {
        let byId = Dictionary(pins.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return rail.compactMap { id in
            byId[id].map { make(pin: $0, place: place($0), me: me, isOffline: isOffline, served: served(id)) }
        }
    }

    /// Ce qui se pose sous le pouce, et ce qui passe derrière ⋯, chacun dans l'ordre de l'offre.
    static func split(_ offered: [UnifiedMapPersonAction],
                      visible: [UnifiedMapPersonAction]) -> (visible: [UnifiedMapPersonAction], more: [UnifiedMapPersonAction]) {
        (offered.filter(visible.contains), offered.filter { !visible.contains($0) })
    }

    /// Le temps restant du partage (#22643) ; `nil` pour un partage sans échéance ou échu.
    func remaining(now: Date) -> SharedLocationWindow? {
        guard !SharedLocationShareTerm.isOpenEnded(deadline) else { return nil }
        let window = SharedLocationWindow(deadline: deadline, now: now)
        return window.isOver ? nil : window
    }

    /// Sans ma position, la distance devient une invitation à l'autoriser (vue E3).
    var invitesMyPosition: Bool { distance == .unknown }

    /// La distance affichée EST le bouton d'itinéraire ; sans elle, « Itinéraire » passe derrière ⋯.
    var directionsBehindMore: Bool { distance == .unknown }

    /// La rangée du bas, dans l'ordre : où elle est (itinéraire ou invite), puis ce qu'on lui fait.
    var buttons: [UnifiedMapCardButton] {
        let lead: [UnifiedMapCardButton] = invitesMyPosition ? [.authorizeDistance] : [.directions]
        return lead + actions.map(UnifiedMapCardButton.action)
    }

    func lineSignals(now: Date) -> [UnifiedMapCardLineSignal] {
        [remaining(now: now).map(UnifiedMapCardLineSignal.remaining),
         shownArrival(now: now).map(UnifiedMapCardLineSignal.arrival),
         shownMotion(now: now).map(UnifiedMapCardLineSignal.motion),
         listening.map(UnifiedMapCardLineSignal.listening)].compactMap { $0 }
    }

    /// ⋯ ne se montre que s'il a quelque chose à ouvrir.
    var hasMore: Bool { !moreActions.isEmpty || !overflow.isEmpty || directionsBehindMore }

    /// Le déplacement à montrer maintenant : servi, frais (cinq minutes) et dessiné (immobile ne se dit pas).
    func shownMotion(now: Date) -> SharedLocationMotion? {
        LocationMotionGlyph.drawn(SharedLocationMotion.shown(motion, updatedAt: updatedAt, now: now))
    }

    /// L'heure d'arrivée à montrer maintenant : servie, et portée par une position de moins de cinq minutes.
    func shownArrival(now: Date) -> SharedLocationShownArrival? {
        arrival?.shown(updatedAt: updatedAt, now: now)
    }

    /// Le relevé de batterie à montrer maintenant : jamais au-delà de la durée de vie du contrat.
    func shownBattery(now: Date) -> BatteryReaderState? {
        battery.flatMap { $0.isExpired(at: now) ? nil : $0 }
    }

    private static func overflow(circle: RelationLevel?, isOffline: Bool,
                                 served: UnifiedMapCardServed) -> [UnifiedMapCardOverflow] {
        UnifiedMapCardOverflow.allCases.filter { item in
            switch item {
            case .shareMine: return !served.sharesMineByDefault
            case .askExtend: return served.canAskExtend && !isOffline
            case .askWhere: return opens(.locationTemporary, for: circle) && !isOffline
            case .withdrawMine: return served.sentMine && !isOffline
            case .history: return opens(.locationHistory, for: circle)
            case .pullBattery: return opens(.deviceBatteryPull, for: circle) && !isOffline
            }
        }
    }

    private static func opens(_ feature: RelationFeature, for circle: RelationLevel?) -> Bool {
        guard let circle else { return false }
        return circle >= feature.minimumLevel
    }
}

/// LE TRAIT DE MOI À LA PERSONNE CHOISIE (#22643) : de ma position à la sienne TELLE QUE SERVIE, avec sa distance
/// au grain du partage (« environ » pour un partage flou). Sans ma position ou sans personne choisie, rien.
nonisolated struct UnifiedMapPersonTrace: Equatable, Sendable {
    let from: UnifiedMapPoint
    let to: UnifiedMapPoint
    let distance: UnifiedMapDistance

    static func make(pin: SharedLocationPin?, me: UnifiedMapPoint?) -> UnifiedMapPersonTrace? {
        guard let pin, let me else { return nil }
        let to = UnifiedMapPoint(latitude: pin.latitude, longitude: pin.longitude)
        return UnifiedMapPersonTrace(from: me, to: to,
                                     distance: UnifiedMapDistance.resolve(from: me, to: to, precision: pin.precision))
    }
}

/// BRING SUR LA FICHE DE LA CARTE (#22640, loi 7 de la planche) : ce qui est fermé est absent, sans cadenas. Un quota
/// épuisé retire l'action — sauf pendant que le Bring envoyé sonne encore, pour qu'elle dise qu'il sonne.
nonisolated enum UnifiedMapCardBring {
    static func isShown(_ availability: BringAvailability?, isRinging: Bool) -> Bool {
        guard let availability, availability.available else { return false }
        return !availability.isExhausted || isRinging
    }
}

/// LES SIGNAUX SERVIS DES FICHES MONTÉES, EN VALEURS (#21325) : la batterie et l'écoute de chaque personne suivie,
/// telles que leurs centres les servent. Une fiche qui sort du montage rend ses valeurs ; aucune cellule n'observe un
/// singleton.
@MainActor
final class UnifiedMapPeopleSignals: ObservableObject {
    @Published private(set) var batteries: [String: BatteryReaderState] = [:]
    @Published private(set) var listenings: [String: AvatarListening] = [:]

    private let battery: (String) -> AnyPublisher<BatteryReaderState?, Never>
    private let listening: (String) -> AnyPublisher<AvatarListening?, Never>
    private var followed: [String: Set<AnyCancellable>] = [:]

    nonisolated deinit {}

    init(battery: @escaping (String) -> AnyPublisher<BatteryReaderState?, Never>,
         listening: @escaping (String) -> AnyPublisher<AvatarListening?, Never>) {
        self.battery = battery
        self.listening = listening
    }

    /// Les centres de l'app : le magasin des batteries servies, la source des écoutes servies.
    static func live() -> UnifiedMapPeopleSignals {
        UnifiedMapPeopleSignals(battery: { BatteryLiveState.stream(of: $0) },
                                listening: { ListeningCenter.shared.source.band($0) })
    }

    func served(_ userId: String) -> UnifiedMapCardServed {
        UnifiedMapCardServed(battery: batteries[userId], listening: listenings[userId])
    }

    /// Suit exactement ces personnes : les nouvelles s'abonnent, celles qui sortent rendent leurs valeurs.
    func follow(_ userIds: Set<String>) {
        followed.keys.filter { !userIds.contains($0) }.forEach(unfollow)
        userIds.filter { followed[$0] == nil }.forEach(subscribe)
    }

    private func unfollow(_ userId: String) {
        followed[userId] = nil
        batteries[userId] = nil
        listenings[userId] = nil
    }

    private func subscribe(_ userId: String) {
        var bag = Set<AnyCancellable>()
        followed[userId] = []
        battery(userId)
            .sink { [weak self] state in self?.batteries[userId] = state }
            .store(in: &bag)
        listening(userId)
            .sink { [weak self] band in self?.listenings[userId] = band }
            .store(in: &bag)
        followed[userId] = bag
    }
}
