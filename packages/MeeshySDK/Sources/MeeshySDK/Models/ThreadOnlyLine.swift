import Foundation

extension MeeshyMessage {
    /// **Une trace** (« Awa a épié la conversation », #26335) : elle ne compte
    /// pas en non-lue et aucun geste ne s'y prend — ni menu, ni citation, ni
    /// sélection.
    public var isConversationTrace: Bool {
        messageSource == .system && threadNotice?.isTrace == true
    }

    /// **Une ligne qui ne sort pas du fil** : une trace ou un avis de capture
    /// n'est jamais l'aperçu d'une ligne de liste, ni ce qui la fait remonter.
    /// La passerelle applique la même règle.
    public var staysInTheThread: Bool {
        isConversationTrace || (messageSource == .system && captureNotice != nil)
    }
}

extension FirstUnreadCandidateMessage {
    /// Les messages d'un fil qui peuvent compter en non-lus : jamais une trace.
    public static func candidates(
        in messages: [MeeshyMessage], id: (MeeshyMessage) -> String = { $0.id }
    ) -> [FirstUnreadCandidateMessage] {
        messages.filter { !$0.isConversationTrace }.map {
            FirstUnreadCandidateMessage(id: id($0), senderId: $0.senderId, createdAt: $0.createdAt)
        }
    }
}
