import Foundation
import MeeshySDK

/// **La loi de l'Activité en direct de l'arrivée d'un Proche** (#24881, moitié iOS de #24709).
///
/// - Elle PROJETTE les arrivées qu'on me sert (`SharedLocationEntry.arrival`) : la passerelle n'en sert qu'au lecteur en
///   précision EXACTE, et la loi ne s'y fie pas moins — une entrée sans précision exacte ne montre rien.
/// - UNE Activité à la fois. Le Proche montré le reste tant que son arrivée est servie : l'îlot ne saute pas d'un visage
///   à l'autre. Quand elle disparaît (arrivé, précision baissée, partage fini, blocage, fantôme), l'arrivée la plus
///   proche suivante prend sa place ; quand plus rien n'arrive, l'Activité se ferme.
/// - Une personne que l'annuaire n'a pas encore nommée attend : aucune Activité ne s'ouvre au nom de « Quelqu'un ».
/// - L'état ne porte jamais une coordonnée : l'heure d'arrivée et la distance qui reste, rien de plus.
enum SharedLocationArrivalActivityLaw {

    struct Shown: Equatable, Sendable {
        let identity: LocationShareActivityLaw.Identity
        let state: SharedLocationArrivalActivityState
    }

    enum Action: Equatable, Sendable {
        case none
        case start(Shown)
        case update(Shown)
        /// Un autre Proche : l'Activité montrée se ferme, la sienne s'ouvre.
        case replace(Shown)
        case end
    }

    struct Step: Equatable, Sendable {
        let shown: Shown?
        let action: Action
    }

    static func step(
        shown: Shown?,
        shares: [String: SharedLocationEntry],
        people: [String: CirclePerson],
        now: Date
    ) -> Step {
        let arriving = shares.compactMapValues { entry -> SharedLocationArrival? in
            guard entry.deadline > now, entry.precision == .exact else { return nil }
            return entry.arrival
        }.filter { people[$0.key] != nil }
        guard let leadId = lead(current: shown?.identity.userId, in: arriving),
              let arrival = arriving[leadId], let person = people[leadId] else {
            return Step(shown: nil, action: shown == nil ? .none : .end)
        }
        let next = Shown(identity: LocationShareActivityLaw.identity(of: person, userId: leadId), state: state(of: arrival))
        guard let shown else { return Step(shown: next, action: .start(next)) }
        if shown.identity != next.identity { return Step(shown: next, action: .replace(next)) }
        return Step(shown: next, action: shown.state == next.state ? .none : .update(next))
    }

    /// L'état final qu'on laisse à une Activité qu'on ferme : la même forme que `event: end` de la passerelle.
    static func ended(at instant: Date) -> SharedLocationArrivalActivityState {
        SharedLocationArrivalActivityState(endedAt: WireDate.string(from: instant))
    }

    /// L'état tel que la passerelle le pousse : des entiers, l'heure en secondes depuis 1970.
    static func state(of arrival: SharedLocationArrival) -> SharedLocationArrivalActivityState {
        SharedLocationArrivalActivityState(
            arrivesAtUnix: Int(arrival.arrivesAt.timeIntervalSince1970.rounded()),
            remainingMeters: arrival.remainingMeters
        )
    }

    // MARK: - Interne

    private static func lead(current: String?, in arriving: [String: SharedLocationArrival]) -> String? {
        if let current, arriving[current] != nil { return current }
        return arriving.min { lhs, rhs in
            lhs.value.arrivesAt == rhs.value.arrivesAt ? lhs.key < rhs.key : lhs.value.arrivesAt < rhs.value.arrivesAt
        }?.key
    }
}
