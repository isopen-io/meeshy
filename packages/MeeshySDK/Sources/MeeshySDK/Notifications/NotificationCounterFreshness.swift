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
    /// Le dernier compte que la passerelle a dit, poussé ou lu, depuis la dernière coupure. La pastille n'en tient pas
    /// lieu : elle bouge aussi sans la passerelle, par un −1 optimiste ou par un push muet qui y écrit le badge des
    /// conversations.
    private var served: Int?
    private var isConnected = false
    /// La dernière coupure, ou le lancement : rien ne s'est annoncé avant.
    private var lostAt = Date()

    var reading: NotificationCounterReading { NotificationCounterReading(pushes: pushes) }

    mutating func pushed(_ unread: Int, at now: Date) {
        pushes += 1
        pushedOnThisConnection = true
        isConnected = true
        servedAt = now
        served = unread
    }

    /// `false` : une poussée est arrivée depuis le départ de cette lecture, elle est plus fraîche.
    mutating func admits(_ unread: Int, read reading: NotificationCounterReading, at now: Date) -> Bool {
        guard reading == self.reading else { return false }
        servedAt = now
        served = unread
        return true
    }

    mutating func connectionOpened() {
        isConnected = true
    }

    mutating func connectionLost(at now: Date = Date()) {
        isConnected = false
        pushedOnThisConnection = false
        served = nil
        lostAt = now
    }

    /// Le compte change : une lecture partie pour l'ancien n'écrit rien sous le nouveau.
    mutating func forget(at now: Date = Date()) {
        connectionLost(at: now)
        pushes += 1
        servedAt = nil
    }

    /// La liste gardée, lue à `readAt`, porte-t-elle dans ses `unread` lignes non lues TOUTES celles que la passerelle
    /// compte ? Trois conditions, et dans le doute la réponse est non :
    /// - la connexion est là, donc ce qui bouge s'annonce ;
    /// - la liste a été relue depuis la dernière coupure. Au retour, le compteur est poussé avant elle : ses vieilles
    ///   lignes, lues ailleurs entre-temps, tiendraient lieu de celles qu'elle ignore ;
    /// - elle en porte au moins autant que le compteur.
    func isFullyHeld(unread: Int, readAt: Date) -> Bool {
        guard isConnected, readAt >= lostAt, let served else { return false }
        return unread >= served
    }

    func isLive(at now: Date) -> Bool {
        guard pushedOnThisConnection, let servedAt else { return false }
        return now.timeIntervalSince(servedAt) < Self.liveWindow
    }

    func wasServed(since instant: Date) -> Bool {
        servedAt.map { $0 >= instant } ?? false
    }
}
