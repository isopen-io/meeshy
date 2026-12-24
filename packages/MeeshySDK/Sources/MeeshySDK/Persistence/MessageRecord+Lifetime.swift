import Foundation

extension MessageRecord {
    /// La durée de vie de cette ligne (#26334).
    public var lifetime: ServedMessageLifetime? {
        get { ServedMessageLifetime(seconds: lifetimeSeconds, endsAt: lifetimeEndsAt) }
        set { (lifetimeSeconds, lifetimeEndsAt) = (newValue?.seconds, newValue?.endsAt) }
    }

    /// L'instant où cette ligne quitte l'appareil (`MeeshyMessage.leavesAt`).
    public var leavesAt: Date? { lifetime?.counted(from: deliveredToAllAt).endsAt }

    /// Une flamme a sa propre fin, qui se voit et emporte ses réponses.
    var isFlame: Bool {
        MessageEffectFlags(rawValue: effectFlags).contains(.ephemeral) || expiresAt != nil || (ephemeralDuration ?? 0) > 0
    }

    /// Partie au bout de sa durée de vie : aucune surface ne montre plus cette ligne.
    public func hasLeftWithItsLifetime(at now: Date) -> Bool {
        MessageLifetimeDeparture.hasLeft(
            lifetime: lifetime, leavesAt: leavesAt, deletedAt: deletedAt, hasItsOwnEnd: isFlame || holdsViewOnce, at: now
        )
    }

    /// Quand elle part, ses réponses restent, sans leur citation.
    var leavesItsReplies: Bool { lifetime != nil && !isFlame }

    /// La durée servie par-dessus celle de la ligne. Un avis que le serveur
    /// réécrit fait foi, durée retirée comprise ; la même version servie deux
    /// fois garde son décompte.
    mutating func adoptServedLifetime(of api: APIMessage) {
        let rewritten = api.threadNotice != nil && isAnotherVersion(api.updatedAt)
        lifetime = ServedMessageLifetime.adopted(api.lifetime, over: lifetime, rewritten: rewritten)
    }

    /// La base arrondit à la milliseconde : en deçà, c'est la même version.
    private func isAnotherVersion(_ served: Date?) -> Bool {
        guard let served else { return false }
        return abs(served.timeIntervalSince(updatedAt)) > 0.000_5
    }

    /// En privé, la commune n'est servie qu'une fois la réception connue du
    /// serveur : l'appareil qui vient de recevoir la compte lui-même, pour que
    /// le message parte à l'heure hors ligne aussi. Le mien attend l'autre.
    func countingLifetime(readBy readerId: String?, now: Date = Date()) -> MessageRecord {
        guard let lifetime, leavesAt == nil, let readerId, senderId != readerId else { return self }
        var next = self
        next.lifetime = lifetime.counted(from: now)
        return next
    }
}
