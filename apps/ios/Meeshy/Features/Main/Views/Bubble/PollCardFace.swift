import Foundation
import MeeshySDK

/// Le sondage qu'un message porte (#12640) : où le lire et où voter. Un message
/// qui n'est pas typé `poll` n'en porte pas.
nonisolated struct PollReference: Equatable, Sendable {
    let conversationId: String
    let messageId: String

    init(conversationId: String, messageId: String) {
        self.conversationId = conversationId
        self.messageId = messageId
    }

    init?(message: Message) {
        guard message.messageType == .poll else { return nil }
        self.init(conversationId: message.conversationId, messageId: message.id)
    }
}

/// Une option telle que la carte et la feuille des résultats la rendent.
nonisolated struct PollOptionRow: Equatable, Identifiable, Sendable {
    let id: String
    let text: String
    let votes: Int
    let percent: Int
    let isMine: Bool
    /// Les votants de l'option ; `nil` dans un sondage anonyme.
    let voterParticipantIds: [String]?
}

/// Ce que la carte et la feuille des résultats montrent d'un sondage servi.
nonisolated struct PollCardFace: Equatable, Sendable {
    let messageId: String
    let question: String
    let isOpen: Bool
    let multipleChoice: Bool
    let anonymous: Bool
    let totalVoters: Int
    let rows: [PollOptionRow]

    init(poll: PollViewerResults, now: Date) {
        let results = poll.results
        messageId = results.messageId
        question = results.question
        isOpen = !results.isClosed(now: now)
        multipleChoice = results.multipleChoice
        anonymous = results.anonymous
        totalVoters = results.totalVoters
        rows = results.options.map { option in
            PollOptionRow(
                id: option.id,
                text: option.text,
                votes: option.votes,
                percent: results.share(of: option),
                isMine: poll.myOptionIds.contains(option.id),
                voterParticipantIds: option.voterParticipantIds
            )
        }
    }
}

/// Cache d'abord, miroir de `poll-card.tsx` : un sondage connu se montre
/// toujours ; « Chargement » ne se dit que sur un cache vide, « Indisponible »
/// que si la lecture a manqué.
nonisolated enum PollCardPhase: Equatable, Sendable {
    case loading
    case unavailable
    case shown(PollCardFace)

    static func of(poll: PollViewerResults?, missed: Bool, now: Date) -> PollCardPhase {
        if let poll { return .shown(PollCardFace(poll: poll, now: now)) }
        return missed ? .unavailable : .loading
    }
}

/// Ce que le dernier vote d'un lecteur a manqué, dit sous la carte ; un nouveau
/// geste l'efface.
nonisolated enum PollVoteNotice: Equatable, Sendable {
    case closed
    case offline
    case failed

    static func of(_ error: Error) -> PollVoteNotice {
        if PollErrorCode.refusal(of: error) == .closed { return .closed }
        if case MeeshyError.network = error { return .offline }
        return error is URLError ? .offline : .failed
    }
}
