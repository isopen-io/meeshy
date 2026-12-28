import Foundation

/// Ce que la cloche avait reçu du socket quand une lecture est PARTIE (#26645). La réponse n'écrit le compteur que si
/// rien de plus frais n'est arrivé pendant l'aller-retour, et ne prouve rien si la connexion s'est ouverte entre-temps.
public struct NotificationCounterReading: Equatable, Sendable {
    let pushes: Int
    let openings: Int

    public init(pushes: Int = 0, openings: Int = 0) {
        self.pushes = pushes
        self.openings = openings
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
    /// Le dernier compte que la passerelle a dit, poussé ou lu, sur CETTE connexion. La pastille n'en tient pas lieu :
    /// elle bouge aussi sans la passerelle, par un −1 optimiste ou par un push muet qui y écrit le badge des
    /// conversations.
    private var served: Int?
    private var openings = 0
    /// La dernière coupure, ou le lancement : rien ne s'est annoncé avant.
    private var lostAt = Date()
    /// L'ouverture de la connexion : ce qui change ensuite s'annonce, une liste lue depuis suit donc la passerelle. `nil`
    /// hors connexion.
    private var followedSince: Date?

    var reading: NotificationCounterReading { NotificationCounterReading(pushes: pushes, openings: openings) }

    mutating func pushed(_ unread: Int, at now: Date) {
        connectionOpened(at: now)
        pushes += 1
        pushedOnThisConnection = true
        servedAt = now
        served = unread
    }

    /// `false` : une poussée est arrivée depuis le départ de cette lecture, elle est plus fraîche.
    ///
    /// Une lecture partie AVANT l'ouverture ignore ce qui est arrivé entre les deux, comme la liste gardée qu'elle vient
    /// d'écrire : elle donne la pastille, elle ne fait pas preuve.
    mutating func admits(_ unread: Int, read reading: NotificationCounterReading, at now: Date) -> Bool {
        let leftOnThisConnection = reading.openings == openings
        if !leftOnThisConnection, followedSince != nil { followedSince = now }
        guard reading.pushes == pushes else { return false }
        servedAt = now
        if leftOnThisConnection { served = unread }
        return true
    }

    /// Un compte lu AVANT l'ouverture ne prouve rien : ce qui est arrivé entre les deux ne s'est pas annoncé. La
    /// passerelle le repousse à la connexion ; celle qui se tait est redemandée à la première ouverture. Un compte poussé
    /// a déjà ouvert la connexion : il reste.
    mutating func connectionOpened(at now: Date = Date()) {
        guard followedSince == nil else { return }
        openings += 1
        followedSince = now
        served = nil
    }

    mutating func connectionLost(at now: Date = Date()) {
        followedSince = nil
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

    /// La liste gardée, lue à `readAt`, suit-elle la passerelle ? La connexion est là, et la liste a été relue depuis
    /// qu'elle est ouverte. Celle d'hier ne sait rien de ce qui est arrivé app fermée ; celle du lancement, lue juste avant
    /// que le socket s'ouvre, rien de ce qui est arrivé entre les deux.
    func isCurrent(readAt: Date) -> Bool {
        followedSince.map { readAt >= $0 } ?? false
    }

    /// Porte-t-elle dans ses `unread` lignes non lues TOUTES celles que la passerelle compte ? Au moins autant que le
    /// compte dit sur cette connexion ; dans le doute, non. Ce compte prouve aussi la liste lue avant l'ouverture, pas celle
    /// d'avant la coupure : au retour, il est poussé avant qu'elle soit relue, et ses vieilles lignes, lues ailleurs
    /// entre-temps, tiendraient lieu de celles qu'elle ignore.
    func isFullyHeld(unread: Int, readAt: Date) -> Bool {
        guard followedSince != nil, readAt >= lostAt, let served else { return false }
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
