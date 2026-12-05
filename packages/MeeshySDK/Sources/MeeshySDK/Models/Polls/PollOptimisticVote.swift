import Foundation

/// Les lois pures du CHOIX d'un lecteur (#12640), miroir de `admitPollChoice`
/// (`packages/shared/types/poll.ts`) et de `toggleChoice`
/// (`apps/web/src/lib/polls/poll-view.ts`).
public enum PollChoice {

    /// Le choix que produit un toucher. Choix unique : l'option touchée remplace
    /// le choix, retouchée elle le retire. Choix multiple : elle se coche ou se décoche.
    public static func toggling(_ optionId: String, in current: [String], multipleChoice: Bool) -> [String] {
        let chosen = current.contains(optionId)
        guard multipleChoice else { return chosen ? [] : [optionId] }
        return chosen ? current.filter { $0 != optionId } : current + [optionId]
    }

    /// Le choix tel que la passerelle l'admet — non vide, connu, sans doublon,
    /// unique si le sondage l'est — rendu dans l'ordre des options ; `nil` sinon
    /// (`POLL_INVALID_CHOICE`).
    public static func admitted(_ optionIds: [String], in poll: PollResults) -> [String]? {
        let wanted = Set(optionIds)
        let known = poll.options.map(\.id)
        guard !wanted.isEmpty, wanted.count == optionIds.count, wanted.isSubset(of: known) else { return nil }
        guard poll.multipleChoice || wanted.count == 1 else { return nil }
        return known.filter(wanted.contains)
    }
}

extension PollViewerResults {

    /// LE VOTE OPTIMISTE : les décomptes attendus une fois que le lecteur a pour
    /// choix `optionIds` (vide ⇒ il retire son vote). Sa voix quitte l'ancien
    /// choix et rejoint le nouveau ; il se compte une fois parmi les votants.
    /// Réversible : rappeler avec le choix d'avant rend les décomptes d'avant.
    /// Les options inconnues sont ignorées ; `voterParticipantIds` ne bouge pas —
    /// la réponse de la passerelle, puis `poll:voted`, font foi.
    public func withMyChoice(_ optionIds: [String]) -> PollViewerResults {
        let known = results.options.map(\.id)
        let before = Set(myOptionIds).intersection(known)
        let after = Set(optionIds).intersection(known)
        let options = results.options.map { option in
            PollOptionResult(
                id: option.id,
                text: option.text,
                votes: max(0, option.votes + Self.weight(option.id, in: after) - Self.weight(option.id, in: before)),
                voterParticipantIds: option.voterParticipantIds
            )
        }
        let totalVoters = max(0, results.totalVoters + (after.isEmpty ? 0 : 1) - (before.isEmpty ? 0 : 1))
        return PollViewerResults(
            results: results.replacing(options: options, totalVoters: totalVoters),
            myOptionIds: known.filter(after.contains)
        )
    }

    /// Les décomptes poussés par `poll:voted` / `poll:closed` remplacent ceux-ci ;
    /// le choix du lecteur reste le sien — une diffusion ne le porte jamais.
    /// Les décomptes d'un AUTRE sondage sont ignorés.
    public func receiving(_ pushed: PollResults) -> PollViewerResults {
        guard pushed.pollId == results.pollId else { return self }
        return PollViewerResults(results: pushed, myOptionIds: myOptionIds)
    }

    private static func weight(_ optionId: String, in choice: Set<String>) -> Int {
        choice.contains(optionId) ? 1 : 0
    }
}

extension PollResults {

    func replacing(options: [PollOptionResult], totalVoters: Int) -> PollResults {
        PollResults(
            pollId: pollId,
            messageId: messageId,
            conversationId: conversationId,
            question: question,
            multipleChoice: multipleChoice,
            anonymous: anonymous,
            closesAt: closesAt,
            closedAt: closedAt,
            totalVoters: totalVoters,
            options: options
        )
    }
}
