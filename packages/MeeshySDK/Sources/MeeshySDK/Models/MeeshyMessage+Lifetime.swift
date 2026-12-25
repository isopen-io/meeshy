import Foundation

extension MeeshyMessage {
    /// Une flamme a sa propre fin, qui se voit et emporte ses réponses.
    public var isFlame: Bool {
        !protectionFlags.isDisjoint(with: [.ephemeral, .ephemeralAfterRead])
            || expiresAt != nil || (effects.ephemeralDuration ?? 0) > 0
    }

    /// Parti au bout de sa durée de vie : aucune surface ne le montre plus (#26334).
    public func hasLeftWithItsLifetime(at now: Date) -> Bool {
        lifetime?.hasEnded(at: now) ?? false
    }

    /// Annoncé expiré, part-il sans trace ? `thread` dit si une flamme citée l'emporte.
    public func endsSilentlyWhenAnnounced(in thread: QuoteCascade.MessageThread, at now: Date) -> Bool {
        MessageLifetimeDeparture.endsSilentlyWhenAnnounced(
            lifetime, isFlame: isFlame, holdsViewOnce: holdsViewOnce, at: now,
            diesWithItsQuote: thread.inheritedDeath(of: self).map { $0 <= now } ?? false
        )
    }

    /// La durée de vie de cette version par-dessus celle de la ligne tenue.
    func adoptingLifetime(over held: MeeshyMessage) -> MeeshyMessage {
        var next = self
        next.lifetime = ServedMessageLifetime.adopted(
            lifetime, over: held.lifetime,
            rewritten: ServedMessageLifetime.rewrites(isSystemLine: messageSource == .system, served: updatedAt, held: held.updatedAt)
        )
        return next
    }
}

extension APIMessage {
    var isSystemLine: Bool { threadNotice != nil || messageSource?.lowercased() == "system" }

    /// `message:edited` d'une ligne système la ressert ENTIÈRE (`ThreadNoticeRewrite`). La bulle d'un appel et la ligne
    /// d'arrivées ont leur propre chemin.
    public var isRewrittenSystemLine: Bool { isSystemLine && callSummary == nil && arrivalsNotice == nil }
}
