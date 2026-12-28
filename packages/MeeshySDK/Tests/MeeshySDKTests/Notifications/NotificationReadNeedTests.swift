import XCTest
import Combine
@testable import MeeshySDK

/// #26645 — ouvrir une conversation ne demande plus au serveur de marquer lu ce que la cloche SAIT déjà lu.
/// #26647 — app partie, socket encore vivant : ce qui arrive dans la conversation restée ouverte ne naît pas lu.
@MainActor
final class NotificationReadNeedTests: XCTestCase {

    private actor Gateway {
        private(set) var asked: [String] = []
        func read(_ id: String) { asked.append(id) }
    }

    private let manager = NotificationToastManager.shared
    private let coordinator = NotificationCoordinator.shared

    override func tearDown() async throws {
        manager.reset()
        manager.forgetOpenConversations()
        manager.sendConversationRead = { _ = try await NotificationService.shared.markConversationRead(conversationId: $0) }
        manager.readUnreadCount = { try await NotificationService.shared.unreadCount() }
        coordinator.setInAppNotificationUnread(0)
        try? await CacheCoordinator.shared.notifications.save([], for: "all")
        try await super.tearDown()
    }

    private func row(_ id: String, conversationId: String? = nil, postId: String? = nil, isRead: Bool = false) -> APINotification {
        APINotification(
            id: id, userId: "u1", type: "new_message", priority: nil, title: nil, subtitle: nil, content: "c",
            actor: nil, context: NotificationContext(conversationId: conversationId, postId: postId), metadata: nil,
            state: NotificationState(isRead: isRead, readAt: nil, createdAt: "2026-07-31T09:00:00.000Z", expiresAt: nil),
            delivery: nil
        )
    }

    private func opening(_ conversationId: String, held: [APINotification], serverUnread: Int) async throws -> [String] {
        manager.reset()
        manager.forgetOpenConversations()
        coordinator.setInAppNotificationUnread(serverUnread)
        try await CacheCoordinator.shared.notifications.save(held, for: "all")
        let gateway = Gateway()
        manager.sendConversationRead = { await gateway.read($0) }
        manager.readUnreadCount = { serverUnread }

        manager.onConversationOpened(conversationId)
        await manager.conversationReadTasks[conversationId]?.value
        return await gateway.asked
    }

    // MARK: - La règle

    func test_mustAsk_emptyBell_asks() {
        XCTAssertTrue(NotificationReadNeed.mustAsk([], scope: .conversation(id: "c1")))
    }

    func test_mustAsk_unreadRowOfTheScope_asks_othersDoNot() {
        let held = [row("n1", conversationId: "c1"), row("n2", postId: "p1", isRead: true)]
        XCTAssertTrue(NotificationReadNeed.mustAsk(held, scope: .conversation(id: "c1"), serverUnread: 1))
        XCTAssertFalse(NotificationReadNeed.mustAsk(held, scope: .conversation(id: "c2"), serverUnread: 1))
        XCTAssertFalse(NotificationReadNeed.mustAsk(held, scope: .post(id: "p1")))
    }

    func test_mustAsk_unreadBeyondTheHeldPage_asks() {
        let held = [row("n1", conversationId: "c1")]
        XCTAssertTrue(
            NotificationReadNeed.mustAsk(held, scope: .conversation(id: "c2"), serverUnread: 4),
            "trois non-lues vivent hors du cache : elles peuvent être de cette conversation")
    }

    // MARK: - Combien de requêtes

    func test_opening_nothingUnreadHere_asksNothing() async throws {
        let asked = try await opening("c1", held: [row("n1", conversationId: "c1", isRead: true)], serverUnread: 0)
        XCTAssertEqual(asked, [])
    }

    /// Le cache est réécrit « lu » par l'ouverture elle-même : l'interroger après cette écriture répondrait toujours non.
    func test_opening_anUnreadRow_asksOnce() async throws {
        let asked = try await opening("c1", held: [row("n1", conversationId: "c1")], serverUnread: 1)
        XCTAssertEqual(asked, ["c1"])
    }

    func test_opening_unknownBell_asksOnce() async throws {
        let asked = try await opening("c1", held: [], serverUnread: 0)
        XCTAssertEqual(asked, ["c1"])
    }

    // MARK: - App partie, socket vivant

    private func message(_ id: String, in conversationId: String) throws -> SocketNotificationEvent {
        let json = #"{"id":"\#(id)","userId":"u1","type":"new_message","content":"Salut","context":{"conversationId":"\#(conversationId)"}}"#
        return try JSONDecoder().decode(SocketNotificationEvent.self, from: Data(json.utf8))
    }

    func test_whileAway_theOpenConversationReadsNothing_andConsumesOnReturn() async throws {
        _ = try await opening("c1", held: [], serverUnread: 0)
        var born: [String] = []
        var consumed: [String] = []
        var bag = Set<AnyCancellable>()
        manager.notificationMarkedRead.sink { born.append($0) }.store(in: &bag)
        manager.conversationNotificationsRead.sink { consumed.append($0) }.store(in: &bag)

        manager.setAway(true)
        manager.handleNewNotification(try message("away-1", in: "c1"))

        XCTAssertEqual(born, [], "personne ne l'a vue")
        XCTAssertNil(manager.currentToast, "le système l'annonce déjà")
        XCTAssertEqual(coordinator.inAppNotificationUnread, 1)

        manager.setAway(false)
        XCTAssertEqual(consumed, ["c1"], "la conversation toujours à l'écran est de nouveau sous les yeux")
    }

    func test_returningWithNothingArrived_consumesNothing() async throws {
        _ = try await opening("c1", held: [], serverUnread: 0)
        var consumed: [String] = []
        var bag = Set<AnyCancellable>()
        manager.conversationNotificationsRead.sink { consumed.append($0) }.store(in: &bag)

        manager.setAway(true)
        manager.setAway(false)

        XCTAssertEqual(consumed, [])
    }
}
