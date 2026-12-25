import Foundation

/// **Ce qu'une charge dit de la citation d'une réponse** (#26334).
///
/// `untouched` : elle n'en dit rien, la citation gravée reste. `withdrawn` : le message cité est au bout de sa durée
/// de vie, la réponse reste sans citation. `served` : la citation telle que la passerelle la décrit maintenant. Un
/// `Optional` confondrait les deux premiers.
public enum ServedQuote: Sendable, Equatable {
    case untouched
    case withdrawn
    case served(ReplyReference)

    /// La citation que la réponse porte ensuite : UNE loi pour le cache, la base et le fil.
    public func adopted(over held: ReplyReference?) -> ReplyReference? {
        switch self {
        case .untouched: return held
        case .withdrawn: return nil
        case .served(let quote): return held.map { quote.following($0) } ?? quote
        }
    }
}

private extension ReplyReference {
    /// Une citation resservie garde ce que la charge tait du MÊME message cité : sa fin et le contour de son auteur.
    /// Scellée ici, elle ne se rouvre pas : la charge peut dater d'avant la suppression.
    func following(_ held: ReplyReference) -> ReplyReference {
        guard held.messageId == messageId, !isQuotedMessageDeleted else { return self }
        guard !held.isQuotedMessageDeleted else { return held }
        var next = self
        next.quotedExitNature = quotedExitNature ?? held.quotedExitNature
        next.quotedExpiresAt = quotedExpiresAt ?? held.quotedExpiresAt
        next.authorRing = authorRing ?? held.authorRing
        return next
    }
}

extension APIMessage {
    /// Ce que cette charge dit de sa citation, composée pour ce lecteur. Une story citée est un instantané figé : une
    /// modification de la réponse n'en dit rien.
    public func servedQuote(currentUserId: String?, preferredLanguages: [String]) -> ServedQuote {
        if quoteIsWithdrawn { return .withdrawn }
        guard let replyTo else { return .untouched }
        return .served(replyTo.toReplyReference(currentUserId: currentUserId, preferredLanguages: preferredLanguages))
    }
}
