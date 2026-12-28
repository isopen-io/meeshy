import Foundation

/// Ce que la cloche avait reçu du socket quand une lecture est PARTIE (#26645). La réponse n'écrit le compteur que si
/// rien de plus frais n'est arrivé pendant l'aller-retour.
public struct NotificationCounterReading: Equatable, Sendable {
    let pushes: Int

    public init(pushes: Int = 0) {
        self.pushes = pushes
    }
}

/// **Le compteur de la cloche est-il tenu par le socket ? (#26645)**
///
/// La passerelle pousse `notification:counts` à la connexion et après chaque changement : tant que CETTE connexion en a
/// livré un, le redemander ne dit rien de plus. Une exception : une notification qui expire sort du compteur sans
/// événement, et une poussée peut se perdre sur un socket à demi mort. Au-delà de `liveWindow`, il se relit donc.
/// Une passerelle qui ne pousse rien à la connexion laisse les lectures d'avant.
struct NotificationCounterFreshness: Equatable, Sendable {
    static let liveWindow: TimeInterval = 300

    private var pushes = 0
    private var pushedOnThisConnection = false
    private var servedAt: Date?
    /// La passerelle l'a dit, poussé ou lu, depuis la dernière coupure : ce qui a bougé ensuite s'est annoncé.
    private(set) var isKnown = false

    var reading: NotificationCounterReading { NotificationCounterReading(pushes: pushes) }

    mutating func pushed(at now: Date) {
        pushes += 1
        pushedOnThisConnection = true
        servedAt = now
        isKnown = true
    }

    /// `false` : une poussée est arrivée depuis le départ de cette lecture, elle est plus fraîche.
    mutating func admits(_ reading: NotificationCounterReading, at now: Date) -> Bool {
        guard reading == self.reading else { return false }
        servedAt = now
        isKnown = true
        return true
    }

    mutating func connectionLost() {
        pushedOnThisConnection = false
        isKnown = false
    }

    /// Le compte change : une lecture partie pour l'ancien n'écrit rien sous le nouveau.
    mutating func forget() {
        pushes += 1
        pushedOnThisConnection = false
        servedAt = nil
        isKnown = false
    }

    func isLive(at now: Date) -> Bool {
        guard pushedOnThisConnection, let servedAt else { return false }
        return now.timeIntervalSince(servedAt) < Self.liveWindow
    }

    func wasServed(since instant: Date) -> Bool {
        servedAt.map { $0 >= instant } ?? false
    }
}
