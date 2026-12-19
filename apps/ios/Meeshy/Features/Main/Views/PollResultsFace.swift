import Foundation
import MeeshySDK

/// Le sondage dont la feuille « Résultats du sondage » est ouverte (#12640).
nonisolated struct PollResultsTarget: Identifiable, Equatable, Sendable {
    let messageId: String

    var id: String { messageId }
}

/// Ce que « Clore le sondage » a manqué, dit dans la feuille des résultats.
nonisolated enum PollCloseFailure: Equatable, Sendable {
    /// `POLL_NOT_CREATOR` : seul l'auteur clôt son sondage.
    case notCreator
    case offline
    case failed

    static func of(_ error: Error) -> PollCloseFailure {
        if PollErrorCode.refusal(of: error) == .notCreator { return .notCreator }
        if case MeeshyError.network = error { return .offline }
        return error is URLError ? .offline : .failed
    }
}

/// Les votants d'une option, tels que la feuille les nomme : ceux dont le nom
/// est connu, dans l'ordre servi, et le nombre des autres.
nonisolated struct PollVoterLine: Equatable, Sendable {
    let names: [String]
    let others: Int

    /// `nil` quand il n'y a personne à nommer : sondage anonyme (la passerelle
    /// ne sert aucun votant), option sans vote, ou aucun nom connu — le
    /// décompte de l'option suffit alors.
    static func of(_ voterParticipantIds: [String]?, names: [String: String]) -> PollVoterLine? {
        guard let voterParticipantIds else { return nil }
        let known = voterParticipantIds.compactMap { names[$0] }
        guard !known.isEmpty else { return nil }
        return PollVoterLine(names: known, others: voterParticipantIds.count - known.count)
    }
}

/// Le nom des membres par identifiant de participant — c'est lui que la
/// passerelle sert dans `voterParticipantIds`.
nonisolated enum PollVoterNames {
    static func index(_ participants: [PaginatedParticipant]) -> [String: String] {
        Dictionary(participants.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
    }
}
