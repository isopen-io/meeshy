import Foundation

/// Ce qui empêche un brouillon de sondage de partir (#12640) — les refus que
/// `pollCreateRequestSchema` (`packages/shared/types/poll.ts`) et la passerelle
/// opposeraient, dits AVANT l'aller-retour. Les index sont ceux de `options`.
public enum PollDraftIssue: Hashable, Sendable {
    case questionEmpty
    case questionTooLong(limit: Int)
    case tooFewOptions(minimum: Int)
    case tooManyOptions(maximum: Int)
    case optionEmpty(index: Int)
    case optionTooLong(index: Int, limit: Int)
    /// L'option reprend une option précédente, à la casse près.
    case duplicateOption(index: Int)
    case closesAtInPast
}

extension PollCreateRequest {

    /// Le brouillon tel qu'il part : question et options rognées, options vides retirées.
    public func cleaned() -> PollCreateRequest {
        PollCreateRequest(
            question: Self.trimmed(question),
            options: options.map(Self.trimmed).filter { !$0.isEmpty },
            multipleChoice: multipleChoice,
            anonymous: anonymous,
            closesAt: closesAt,
            clientMessageId: clientMessageId,
            originalLanguage: originalLanguage
        )
    }

    /// Tout ce que la passerelle refuserait, dans l'ordre de lecture : la
    /// question, le nombre d'options, chaque option, l'échéance. Vide ⇒ il part.
    public func issues(now: Date) -> [PollDraftIssue] {
        questionIssues + optionCountIssues + optionIssues + closesAtIssues(now: now)
    }

    public func firstIssue(now: Date) -> PollDraftIssue? {
        issues(now: now).first
    }

    private var questionIssues: [PollDraftIssue] {
        let text = Self.trimmed(question)
        if text.isEmpty { return [.questionEmpty] }
        if text.utf16.count > PollLimits.questionMaxLength { return [.questionTooLong(limit: PollLimits.questionMaxLength)] }
        return []
    }

    private var optionCountIssues: [PollDraftIssue] {
        if options.count < PollLimits.minOptions { return [.tooFewOptions(minimum: PollLimits.minOptions)] }
        if options.count > PollLimits.maxOptions { return [.tooManyOptions(maximum: PollLimits.maxOptions)] }
        return []
    }

    private var optionIssues: [PollDraftIssue] {
        let texts = options.map(Self.trimmed)
        let folded = texts.map { $0.lowercased() }
        return texts.indices.compactMap { index in
            let text = texts[index]
            if text.isEmpty { return .optionEmpty(index: index) }
            if text.utf16.count > PollLimits.optionMaxLength { return .optionTooLong(index: index, limit: PollLimits.optionMaxLength) }
            if folded[..<index].contains(folded[index]) { return .duplicateOption(index: index) }
            return nil
        }
    }

    private func closesAtIssues(now: Date) -> [PollDraftIssue] {
        guard let closesAt, closesAt <= now else { return [] }
        return [.closesAtInPast]
    }

    private static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
