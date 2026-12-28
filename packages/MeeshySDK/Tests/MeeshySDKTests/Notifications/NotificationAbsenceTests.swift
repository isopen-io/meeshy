import XCTest
import Combine
@testable import MeeshySDK

/// #26647 — app partie, socket encore vivant : ce qui arrive dans la conversation restée ouverte ne naît pas lu.
@MainActor
final class NotificationAbsenceTests: XCTestCase {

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

    /// La conversation est à l'écran : ce que son ouverture elle-même consomme est réglé avant le témoin.
    private func open(_ conversationId: String) async throws {
        manager.reset()
        manager.forgetOpenConversations()
        coordinator.setInAppNotificationUnread(0)
        try await CacheCoordinator.shared.notifications.save([], for: "all")
        manager.sendConversationRead = { _ in }
        manager.readUnreadCount = { 0 }

        manager.onConversationOpened(conversationId)
        await manager.readTasks[.conversation(id: conversationId)]?.value
    }

    private func message(_ id: String, in conversationId: String) throws -> SocketNotificationEvent {
        let json = #"{"id":"\#(id)","userId":"u1","type":"new_message","content":"Salut","context":{"conversationId":"\#(conversationId)"}}"#
        return try JSONDecoder().decode(SocketNotificationEvent.self, from: Data(json.utf8))
    }

    func test_whileAway_theOpenConversationReadsNothing_andConsumesOnReturn() async throws {
        try await open("c1")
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
        try await open("c1")
        var consumed: [String] = []
        var bag = Set<AnyCancellable>()
        manager.conversationNotificationsRead.sink { consumed.append($0) }.store(in: &bag)

        manager.setAway(true)
        manager.setAway(false)

        XCTAssertEqual(consumed, [])
    }
}
