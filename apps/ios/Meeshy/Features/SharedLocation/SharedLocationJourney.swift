import Foundation
import MapKit
import MeeshySDK

/// « JUSQU'À L'ARRIVÉE » (#24709) : la destination de MON trajet. Elle ne quitte jamais l'appareil : seuls le temps et
/// la distance qui restent partent avec ma position (`position.arrival`, #24706), et la passerelle ne les sert qu'au
/// lecteur en précision exacte. Le trajet dure au plus le partage le plus long (8 h) ; il se tient en mémoire, et un
/// lancement suivant reprend le partage comme un partage ordinaire, sans heure d'arrivée.
nonisolated struct SharedLocationJourney: Equatable, Sendable {
    /// Plus près que ça, on est arrivé : le partage s'arrête.
    static let reachedWithinMeters: Double = 100
    /// Le partage le plus long : un trajet n'y survit pas.
    static let longest: TimeInterval = SharedLocationShareDuration.eightHours.interval

    let destination: SharedLocationFix
    let name: String?
    let until: Date

    /// `nil` : une destination hors du globe.
    init?(place: SharedPlace, now: Date) {
        guard let destination = SharedLocationFix(latitude: place.latitude, longitude: place.longitude) else { return nil }
        self.destination = destination
        let trimmed = place.name?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.name = trimmed?.isEmpty == false ? trimmed : nil
        self.until = now.addingTimeInterval(Self.longest)
    }

    /// Arrivé : un relevé assez PRÉCIS pour l'affirmer, dans le rayon. Un relevé flou dont le centre tombe près de la
    /// destination ne coupe jamais le partage.
    func isReached(by fix: SharedLocationFix) -> Bool {
        isNear(fix) && (fix.accuracy ?? .infinity) <= Self.reachedWithinMeters
    }

    func isNear(_ fix: SharedLocationFix) -> Bool {
        fix.distance(to: destination) <= Self.reachedWithinMeters
    }

    func isOver(now: Date) -> Bool {
        now >= until
    }
}

/// Le trajet en cours du compte, s'il y en a un. La feuille de partage le pose ; l'émetteur le lit à chaque relevé, et
/// le clôt à l'arrêt du partage, à l'arrivée, ou quand la passerelle ne sert plus de partage.
@MainActor
final class SharedLocationJourneyStore: ObservableObject {
    @Published private(set) var current: SharedLocationJourney?

    nonisolated deinit {}

    func begin(_ journey: SharedLocationJourney) {
        current = journey
    }

    func end() {
        current = nil
    }
}

/// Comment l'appareil se déplace vers sa destination, lu du mouvement qu'il connaît (#19887) : à pied ou en courant,
/// l'itinéraire piéton ; sinon (en voiture, à vélo, immobile ou inconnu) l'itinéraire routier.
nonisolated enum SharedLocationJourneyTransport: Equatable, Sendable {
    case walking
    case driving

    static func of(_ motion: SharedLocationMotion?) -> SharedLocationJourneyTransport {
        switch motion {
        case .walking, .running: return .walking
        default: return .driving
        }
    }
}

/// QUAND REDEMANDER UN ITINÉRAIRE (#24709). Le calcul d'un itinéraire est compté par Apple : il ne se refait qu'après
/// une minute, un vrai déplacement, ou un autre trajet. Entre deux calculs, l'estimation précédente VIEILLIT (le temps
/// passé se retire, la distance reste) : jamais elle ne reste figée à l'heure de son calcul.
nonisolated enum SharedLocationArrivalRoutePolicy {
    struct Routed: Equatable, Sendable {
        let estimate: SharedLocationArrivalEstimate
        let at: Date
        let from: SharedLocationFix
        let journey: SharedLocationJourney
    }

    static let refreshAfter: TimeInterval = 60
    static let refreshAfterMeters: Double = 300

    static func needsRoute(from fix: SharedLocationFix, to journey: SharedLocationJourney, now: Date, last: Routed?) -> Bool {
        guard let last, last.journey == journey else { return true }
        return now.timeIntervalSince(last.at) >= refreshAfter || fix.distance(to: last.from) >= refreshAfterMeters
    }

    static func aged(_ last: Routed, now: Date) -> SharedLocationArrivalEstimate? {
        let elapsed = max(0, now.timeIntervalSince(last.at))
        return SharedLocationArrivalEstimate(etaSeconds: max(0, Double(last.estimate.etaSeconds) - elapsed),
                                             remainingMeters: Double(last.estimate.remainingMeters))
    }
}

/// Dans combien de temps, et à quelle distance, ce relevé est de la destination. L'app le tient de MapKit
/// (`MapKitSharedLocationArrivalEstimator`) ; un témoin le simule. `nil` : rien de sûr à dire, aucune arrivée ne part.
@MainActor
protocol SharedLocationArrivalEstimating: AnyObject {
    func estimate(from fix: SharedLocationFix, to journey: SharedLocationJourney) async -> SharedLocationArrivalEstimate?
}

/// L'estimation par `MKDirections.calculateETA`, calculée sur l'appareil : ni ma position ni ma destination ne passent
/// par la passerelle pour cela (l'itinéraire, lui, se demande à Apple, comme le sélecteur de lieu). Seul le PREMIER
/// itinéraire d'un trajet s'attend, au geste « Partager » ; les suivants se rafraîchissent à côté, sans retenir l'envoi
/// (ni donc « Arrêter », qui attend le même verrou). Un échec se retient une minute avant de redemander.
@MainActor
final class MapKitSharedLocationArrivalEstimator: SharedLocationArrivalEstimating {
    private let now: () -> Date
    private var last: SharedLocationArrivalRoutePolicy.Routed?
    private var lastAttempt: Date?
    private var refreshing: Task<Void, Never>?

    nonisolated deinit {}

    init(now: @escaping () -> Date = Date.init) {
        self.now = now
    }

    func estimate(from fix: SharedLocationFix, to journey: SharedLocationJourney) async -> SharedLocationArrivalEstimate? {
        let at = now()
        let known = last?.journey == journey ? last : nil
        let aged = known.flatMap { SharedLocationArrivalRoutePolicy.aged($0, now: at) }
        guard SharedLocationArrivalRoutePolicy.needsRoute(from: fix, to: journey, now: at, last: known),
              !recentlyAttempted(at), refreshing == nil else { return aged }
        lastAttempt = at
        guard known != nil else { return await settle(route(from: fix, to: journey), from: fix, to: journey, at: at) }
        refreshing = Task { [weak self] in
            guard let self else { return }
            _ = self.settle(await self.route(from: fix, to: journey), from: fix, to: journey, at: at)
            self.refreshing = nil
        }
        return aged
    }

    private func recentlyAttempted(_ at: Date) -> Bool {
        lastAttempt.map { at.timeIntervalSince($0) < SharedLocationArrivalRoutePolicy.refreshAfter } ?? false
    }

    private func settle(_ routed: SharedLocationArrivalEstimate?, from fix: SharedLocationFix, to journey: SharedLocationJourney,
                        at: Date) -> SharedLocationArrivalEstimate? {
        guard let routed else { return nil }
        last = .init(estimate: routed, at: at, from: fix, journey: journey)
        return routed
    }

    private func route(from fix: SharedLocationFix, to journey: SharedLocationJourney) async -> SharedLocationArrivalEstimate? {
        let request = MKDirections.Request()
        request.source = Self.item(fix)
        request.destination = Self.item(journey.destination)
        request.transportType = SharedLocationJourneyTransport.of(fix.motion) == .walking ? .walking : .automobile
        guard let response = try? await MKDirections(request: request).calculateETA() else { return nil }
        return SharedLocationArrivalEstimate(etaSeconds: response.expectedTravelTime, remainingMeters: response.distance)
    }

    private static func item(_ fix: SharedLocationFix) -> MKMapItem {
        MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: fix.latitude, longitude: fix.longitude)))
    }
}
