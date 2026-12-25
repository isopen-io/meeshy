import Foundation

/// Ce qu'une annonce dit des DEUX réglages communs d'une conversation : la durée de vie de ses
/// messages (#26334) et le fond de tous (#26356). Clé absente : inchangé ; `null` : durée
/// désactivée, fond revenu à la Signature.
public struct ConversationCommonSettingsUpdate: Sendable, Hashable {
    public let messageLifetimeSeconds: PreviewFieldUpdate<Int>
    public let sharedBackground: PreviewFieldUpdate<SharedConversationBackground>

    public static let unchanged = ConversationCommonSettingsUpdate()

    public init(
        messageLifetimeSeconds: PreviewFieldUpdate<Int> = .unchanged,
        sharedBackground: PreviewFieldUpdate<SharedConversationBackground> = .unchanged
    ) {
        self.messageLifetimeSeconds = messageLifetimeSeconds
        self.sharedBackground = sharedBackground
    }
}

public extension MeeshyConversation {
    /// Range ce que l'annonce en dit ; `true` quand quelque chose a changé.
    @discardableResult
    mutating func adopt(_ update: ConversationCommonSettingsUpdate) -> Bool {
        let before = (messageLifetimeSeconds, sharedBackground)
        if case .replaced(let seconds) = update.messageLifetimeSeconds { messageLifetimeSeconds = seconds }
        if case .replaced(let background) = update.sharedBackground { sharedBackground = background }
        return before != (messageLifetimeSeconds, sharedBackground)
    }

    /// `nil` quand l'annonce ne change rien : un fil ouvert ne se redessine pas.
    func adopting(_ update: ConversationCommonSettingsUpdate) -> MeeshyConversation? {
        var next = self
        return next.adopt(update) ? next : nil
    }

    func adoptingCommonSettings(_ event: ConversationUpdatedEvent) -> MeeshyConversation? {
        event.conversationId == id ? adopting(event.commonSettings) : nil
    }

    internal func servingCommonSettings(of served: APIConversation) -> MeeshyConversation {
        var conversation = self
        conversation.messageLifetimeSeconds = served.messageLifetimeSeconds
        conversation.sharedBackground = served.sharedBackground?.value
        return conversation
    }
}

/// Le relais vers un fil OUVERT de ce qu'une liste rafraîchie a appris pendant une coupure : ce
/// fil-là n'a reçu aucune annonce. Le premier amorçage ne relaie rien.
public enum ConversationCommonSettingsChange {
    public static let notification = Notification.Name("meeshy.conversation-common-settings.changed")
    private static let conversationIdKey = "conversationId"
    private static let updateKey = "update"

    static func relay(from previous: MeeshyConversation, to next: MeeshyConversation) {
        guard previous.messageLifetimeSeconds != next.messageLifetimeSeconds
                || previous.sharedBackground != next.sharedBackground else { return }
        let update = ConversationCommonSettingsUpdate(
            messageLifetimeSeconds: .replaced(next.messageLifetimeSeconds),
            sharedBackground: .replaced(next.sharedBackground)
        )
        NotificationCenter.default.post(name: notification, object: nil, userInfo: [conversationIdKey: next.id, updateKey: update])
    }

    public static func update(in notification: Notification, for conversationId: String) -> ConversationCommonSettingsUpdate? {
        guard notification.userInfo?[conversationIdKey] as? String == conversationId else { return nil }
        return notification.userInfo?[updateKey] as? ConversationCommonSettingsUpdate
    }
}
