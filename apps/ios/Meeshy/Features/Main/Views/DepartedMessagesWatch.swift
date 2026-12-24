import SwiftUI
import MeeshySDK

/// **Une vue qui tient ses propres messages les oublie quand leur durée de vie
/// les emporte** (#26334). `forget` reçoit leurs identifiants, locaux et serveur.
struct DepartedMessagesWatch: ViewModifier {
    let forget: (Set<String>) -> Void

    func body(content: Content) -> some View {
        content.onReceive(NotificationCenter.default.publisher(for: .messageStoreShouldRefresh)) { notification in
            let departed = notification.departedMessageIds
            guard !departed.isEmpty else { return }
            forget(departed)
        }
    }
}

/// La réponse en cours perd sa citation avec le message cité.
struct DepartedQuoteWatch: ViewModifier {
    let conversationId: String
    @Binding var reply: ReplyReference?

    func body(content: Content) -> some View {
        content.modifier(DepartedMessagesWatch { departed in
            guard let quoted = reply?.messageId, departed.contains(quoted) else { return }
            ReplyContextCleaner(conversationId: conversationId).clear(pendingReplyReference: &reply)
        })
    }
}
