import Foundation

extension MeeshyMessage {
    /// Une flamme a sa propre fin, qui se voit et emporte ses réponses.
    public var isFlame: Bool {
        protectionFlags.contains(.ephemeral) || expiresAt != nil || (effects.ephemeralDuration ?? 0) > 0
    }

    /// Une flamme ou une vue unique : la durée de vie ne prend ce message qu'une fois passée.
    public var hasItsOwnEnd: Bool { isFlame || holdsViewOnce }

    /// Parti au bout de sa durée de vie : aucune surface ne le montre plus (#26334).
    public func hasLeftWithItsLifetime(at now: Date) -> Bool {
        MessageLifetimeDeparture.hasLeft(
            lifetime: lifetime, leavesAt: leavesAt, deletedAt: deletedAt, hasItsOwnEnd: hasItsOwnEnd, at: now
        )
    }

    /// L'annonce de sa fin le fait-elle partir sans trace ?
    public var leavesInSilence: Bool {
        MessageLifetimeDeparture.leavesInSilence(lifetime, hasItsOwnEnd: hasItsOwnEnd)
    }
}

extension APIMessageReplyTo {
    /// `expiresAt` n'en dit rien ici : c'est aussi la marque d'une citation scellée.
    var isFlame: Bool {
        let flags = MessageEffectFlags(rawValue: effectFlags ?? 0)
        return (ephemeralDuration ?? 0) > 0 || flags.contains(.ephemeral) || flags.contains(.ephemeralAfterRead)
    }
}

extension APIMessage {
    /// Le message cité, sauf celui que sa durée de vie a emporté : la réponse
    /// reste alors sans citation.
    var livingReplyTo: APIMessageReplyTo? {
        replyTo.flatMap { quoted in
            MessageLifetimeDeparture.sealsQuote(deletedAt: quoted.deletedAt, expiresAt: quoted.expiresAt, isFlame: quoted.isFlame)
                ? nil : quoted
        }
    }
}
