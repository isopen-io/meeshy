import Foundation

extension MessageRecord {
    /// La durée de vie de cette ligne (#26334).
    public var lifetime: ServedMessageLifetime? {
        get { ServedMessageLifetime(seconds: lifetimeSeconds, endsAt: lifetimeEndsAt) }
        set { (lifetimeSeconds, lifetimeEndsAt) = (newValue?.seconds, newValue?.endsAt) }
    }

    /// L'instant où cette ligne quitte l'appareil (`MeeshyMessage.leavesAt`).
    public var leavesAt: Date? { lifetime?.endsAt }

    /// Une flamme a sa propre fin, qui se voit et emporte ses réponses.
    var isFlame: Bool {
        !MessageEffectFlags(rawValue: effectFlags).isDisjoint(with: [.ephemeral, .ephemeralAfterRead])
            || expiresAt != nil || (ephemeralDuration ?? 0) > 0
    }

    /// Partie au bout de sa durée de vie : aucune surface ne montre plus cette ligne.
    public func hasLeftWithItsLifetime(at now: Date) -> Bool {
        lifetime?.hasEnded(at: now) ?? false
    }

    /// Quand elle part, ses réponses restent, sans leur citation.
    var leavesItsReplies: Bool { lifetime != nil && !isFlame }

    /// La durée servie par-dessus celle de la ligne.
    mutating func adoptServedLifetime(of api: APIMessage) {
        let rewritten = ServedMessageLifetime.rewrites(isSystemLine: api.isSystemLine, served: api.updatedAt, held: updatedAt)
        lifetime = ServedMessageLifetime.adopted(api.lifetime, over: lifetime, rewritten: rewritten)
    }

    /// En privé, la commune n'est servie qu'une fois la réception connue du
    /// serveur : l'appareil qui vient de recevoir la compte lui-même, pour que
    /// le message parte à l'heure hors ligne aussi. Le mien attend la date servie.
    func countingLifetime(readBy readerId: String?, now: Date = Date()) -> MessageRecord {
        guard let lifetime, leavesAt == nil, let readerId, senderId != readerId else { return self }
        var next = self
        next.lifetime = lifetime.counted(from: now)
        return next
    }
}
