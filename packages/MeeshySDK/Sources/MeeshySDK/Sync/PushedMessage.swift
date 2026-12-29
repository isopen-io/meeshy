import Foundation
import MeeshyCore

/// Le message qu'un push nomme (#26650). App ouverte, iOS remet ce push deux fois, en silence et pour l'afficher, et la
/// socket a en général déjà livré le message : il ne se lit que si elle ne l'a pas apporté.
public struct PushedMessage: Sendable {

    /// Les push qui annoncent le message lui-même. Une réaction, une édition ou une épingle nomment aussi un message que
    /// l'appareil tient, pour dire qu'il a changé : ceux-là se lisent toujours.
    private static let arrivals = [
        MeeshyNotificationType.newMessage, .messageReply, .userMentioned
    ].map(\.rawValue)

    public let id: String?
    private let type: String?

    public init(userInfo: [AnyHashable: Any]) {
        id = userInfo["messageId"] as? String
        type = userInfo["type"] as? String
    }

    public func bring(
        into conversationId: String,
        engine: any ConversationSyncEngineProviding = ConversationSyncEngine.shared,
        delivered: SocketDeliveredMessages = .shared
    ) async {
        guard !isHeld(delivered) else { return }
        await engine.ensureMessages(for: conversationId, holding: id)
    }

    private func isHeld(_ delivered: SocketDeliveredMessages) -> Bool {
        guard let type, Self.arrivals.contains(type) else { return false }
        return delivered.contains(id)
    }
}
