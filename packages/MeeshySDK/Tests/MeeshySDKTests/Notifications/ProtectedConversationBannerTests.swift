import Combine
import XCTest
@testable import MeeshySDK

/// **App ouverte, une conversation protégée ne s'annonce jamais** (#26802, directive porteur du 2026-12-29) : à code ou
/// rangée dans le Kernel, directe ou de groupe, elle n'a ni bannière ni vibration. Sa notification est gardée et comptée,
/// la cloche la montre. Une conversation ordinaire, groupe compris, garde sa bannière.
@MainActor
final class ProtectedConversationBannerTests: XCTestCase {

    private let protected = "c-protected"

    override func setUp() {
        super.setUp()
        UserPreferencesManager.shared.resetToDefaults()
        UserPreferencesManager.shared.pendingCategories.removeAll()
        let manager = NotificationToastManager.shared
        manager.forgetOpenConversations()
        manager.dismissToast()
        manager.conversationIsProtected = { [protected] in $0 == protected }
    }

    override func tearDown() {
        let manager = NotificationToastManager.shared
        manager.conversationIsProtected = nil
        manager.hapticPlayer = nil
        manager.dismissToast()
        UserPreferencesManager.shared.resetToDefaults()
        UserPreferencesManager.shared.pendingCategories.removeAll()
        super.tearDown()
    }

    private func makeEvent(_ conversationId: String?, conversationType: String, type: String = "new_message") throws -> SocketNotificationEvent {
        let context = conversationId.map {
            "\"context\": { \"conversationId\": \"\($0)\", \"conversationTitle\": \"Équipe\", \"conversationType\": \"\(conversationType)\" },"
        } ?? ""
        return try JSONDecoder().decode(SocketNotificationEvent.self, from: Data("""
        { "id": "\(UUID().uuidString)", "userId": "u1", "type": "\(type)", "content": "Salut", \(context)
          "actor": { "id": "a1", "username": "alice", "displayName": "Alice" } }
        """.utf8))
    }

    /// Ce que l'arrivée d'une notification a montré, fait vibrer et compté.
    private func receive(_ event: SocketNotificationEvent) -> (banner: String?, haptics: Int, received: [String], counted: Int) {
        let manager = NotificationToastManager.shared
        var haptics = 0
        var received: [String] = []
        manager.hapticPlayer = { haptics += 1 }
        let listener = manager.newNotificationReceived.sink { received.append($0.id) }
        defer { listener.cancel() }
        let before = NotificationCoordinator.shared.inAppNotificationUnread

        manager.handleNewNotification(event)

        return (manager.currentToast?.id, haptics, received, NotificationCoordinator.shared.inAppNotificationUnread - before)
    }

    func test_protectedConversation_direct_showsNoBanner_andDoesNotVibrate() throws {
        let outcome = receive(try makeEvent(protected, conversationType: "direct"))

        XCTAssertNil(outcome.banner)
        XCTAssertEqual(outcome.haptics, 0)
    }

    func test_protectedConversation_group_showsNoBanner_andDoesNotVibrate() throws {
        let outcome = receive(try makeEvent(protected, conversationType: "group"))

        XCTAssertNil(outcome.banner)
        XCTAssertEqual(outcome.haptics, 0)
    }

    /// Pas seulement les messages : une réaction, une réponse ou un appel manqué nomment aussi la conversation.
    func test_protectedConversation_everyKindOfNotification_staysSilent() throws {
        for type in ["message_reply", "message_reaction", "user_mentioned", "missed_call"] {
            let outcome = receive(try makeEvent(protected, conversationType: "group", type: type))

            XCTAssertNil(outcome.banner, type)
            XCTAssertEqual(outcome.haptics, 0, type)
        }
    }

    /// Tue à l'écran, elle n'est pas perdue : la cloche la reçoit et le compteur la compte.
    func test_protectedConversation_isStillReceivedAndCounted() throws {
        let event = try makeEvent(protected, conversationType: "group")

        let outcome = receive(event)

        XCTAssertEqual(outcome.received, [event.id])
        XCTAssertEqual(outcome.counted, 1)
    }

    func test_ordinaryConversation_groupOrDirect_keepsItsBanner() throws {
        for conversationType in ["group", "direct"] {
            let event = try makeEvent("c-ordinary", conversationType: conversationType)

            let outcome = receive(event)

            XCTAssertEqual(outcome.banner, event.id, conversationType)
            XCTAssertEqual(outcome.haptics, 1, conversationType)
        }
    }

    /// Une notification qui ne vient d'aucune conversation n'a rien à protéger.
    func test_notificationWithoutAConversation_keepsItsBanner() throws {
        let event = try makeEvent(nil, conversationType: "", type: "friend_request")

        XCTAssertEqual(receive(event).banner, event.id)
    }
}
