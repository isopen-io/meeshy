import Foundation

/// La messagerie offerte à l'appelant d'un appel 1:1 resté sans réponse (#21180) : l'appel qu'elle suit, la
/// conversation directe où elle part, et le nom que l'offre montre.
nonisolated struct VoicemailOffer: Equatable, Sendable {
    let callId: String
    let conversationId: String
    let peerName: String
}

/// Ce que la fin d'un appel dit d'elle-même, lu avant que l'identité de l'appel ne s'efface.
nonisolated struct VoicemailOfferFacts: Equatable, Sendable {
    let reason: CallEndReason
    let wasOutgoing: Bool
    let isGroup: Bool
    let answeredSeconds: TimeInterval
    let callId: String?
    let conversationId: String?
    let peerName: String?
}

/// Planche `planche-origine-et-audios.html` § 5 : l'appel est manqué, refusé, ou la personne est injoignable — et
/// c'est moi qui appelais, à une seule personne, sans qu'elle ait décroché. La passerelle rejuge tout cela
/// (`voicemailRefusal`) : l'offre ne fait que ne pas proposer ce qu'elle refuserait.
nonisolated enum VoicemailOfferPolicy {
    /// Défaut tracé sur #21180 (label `décision-par-défaut`) : dix secondes d'offre.
    static let offerSeconds: TimeInterval = 10

    static func offer(for facts: VoicemailOfferFacts) -> VoicemailOffer? {
        guard facts.wasOutgoing, !facts.isGroup, facts.answeredSeconds <= 0, isUnanswered(facts.reason),
              let callId = facts.callId, !callId.isEmpty,
              let conversationId = facts.conversationId, !conversationId.isEmpty else { return nil }
        return VoicemailOffer(callId: callId, conversationId: conversationId, peerName: facts.peerName ?? "")
    }

    private static func isUnanswered(_ reason: CallEndReason) -> Bool {
        switch reason {
        case .missed, .rejected, .failed: return true
        case .local, .remote, .connectionLost: return false
        }
    }
}

/// Combien de temps l'écran de fin d'appel reste avant de se retirer seul : une messagerie offerte le tient au moins
/// le temps de l'offre.
nonisolated enum CallEndedHold {
    static func seconds(settleDelay: TimeInterval, offersVoicemail: Bool) -> TimeInterval {
        offersVoicemail ? max(settleDelay, VoicemailOfferPolicy.offerSeconds) : settleDelay
    }
}

/// Le plafond de la messagerie, le même que le vocal du fil : 1:15, avec les dix dernières secondes décomptées
/// (`packages/shared/types/capture-limits.ts`, 75 s pour la voix).
nonisolated enum VoicemailRecordingBudget {
    static let limit: TimeInterval = 75
    static let warningLead: TimeInterval = 10

    /// `nil` avant les dix dernières secondes ; ensuite, ce qu'il reste, arrondi à la seconde supérieure.
    static func secondsLeftToShow(after elapsed: TimeInterval) -> Int? {
        guard elapsed >= limit - warningLead else { return nil }
        return max(0, Int((limit - elapsed).rounded(.up)))
    }

    static func isExhausted(after elapsed: TimeInterval) -> Bool { elapsed >= limit }
}

extension VoicemailOfferFacts {
    /// Lu à l'entrée de `.ended`, avant que le retour à `.idle` n'efface l'identité de l'appel.
    @MainActor
    init(endedCall call: CallManager) {
        let reason: CallEndReason = if case .ended(let reason) = call.callState { reason } else { .local }
        self.init(
            reason: reason, wasOutgoing: call.lastCallWasOutgoing, isGroup: call.isGroupMeshCall,
            answeredSeconds: call.callDuration, callId: call.currentCallId, conversationId: call.conversationId,
            peerName: call.remoteUsername
        )
    }
}

/// #24212 — ce que la rangée de fin d'appel propose : l'action utile à gauche, « Fermer » toujours à droite.
/// Un échec transitoire offre « Réessayer », un appel resté sans réponse « Laisser un message » (qui prime :
/// une seule rangée) ; une fin ordinaire ne propose rien, l'écran se retire seul.
nonisolated enum CallEndedChoice: Equatable, Sendable {
    case retry
    case leaveMessage
    case close
}

nonisolated enum CallEndedChoices {
    static func resolve(canRetry: Bool, offersVoicemail: Bool) -> [CallEndedChoice] {
        if offersVoicemail { return [.leaveMessage, .close] }
        if canRetry { return [.retry, .close] }
        return []
    }
}

/// Ce que l'écran de fin fait de la messagerie offerte : ne pas l'offrir vers une conversation chiffrée de bout en
/// bout, qui ne reçoit pas encore de pièce jointe depuis iOS ; tenir l'écran le temps de l'enregistrement ; le
/// retirer à l'envoi ou à l'abandon.
@MainActor
enum CallEndedVoicemail {
    static func unlessSealed(_ candidate: VoicemailOffer?) async -> VoicemailOffer? {
        guard let candidate else { return nil }
        return await EndToEndDestinationGuard.live(candidate.conversationId) ? nil : candidate
    }

    static func hold(_ call: CallManager) {
        guard case .ended = call.callState, call.voicemailOffer != nil else { return }
        call.settleToken = nil
    }

    static func dismiss(_ call: CallManager) {
        guard case .ended = call.callState else { return }
        call.resetEndedStateForNewCall()
    }
}
