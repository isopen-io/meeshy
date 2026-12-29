import XCTest
@testable import MeeshySDK

/// #26645 — le compteur de la cloche se prend du socket et de la liste. Ce qu'on compte ici : combien de requêtes
/// partent pour lui seul, et laquelle de deux réponses gagne.
@MainActor
final class NotificationUnreadCountSourcingTests: XCTestCase {

    private actor Gateway {
        private(set) var reads = 0
        func read(_ count: Int) -> Int { reads += 1; return count }
    }

    private let manager = NotificationToastManager.shared
    private let coordinator = NotificationCoordinator.shared

    private func startsAfresh() {
        manager.lastUnreadRefreshAt = nil
        coordinator.counter = NotificationCounterFreshness()
        coordinator.setInAppNotificationUnread(0)
    }

    private func serving(_ count: Int) -> Gateway {
        startsAfresh()
        let gateway = Gateway()
        manager.readUnreadCount = { await gateway.read(count) }
        return gateway
    }

    override func tearDown() async throws {
        startsAfresh()
        manager.readUnreadCount = { try await NotificationService.shared.unreadCount() }
        try await super.tearDown()
    }

    // MARK: - Après une écriture, ou en quittant un écran

    func test_whenTheSocketDeliveredTheCount_aWriteAsksForNothing() async {
        let gateway = serving(9)
        coordinator.applyInAppNotificationCounts(total: 12, unread: 3)

        await manager.ensureUnreadCount()

        let reads = await gateway.reads
        XCTAssertEqual(reads, 0)
        XCTAssertEqual(coordinator.inAppNotificationUnread, 3)
    }

    /// Socket absent, ou passerelle qui n'a encore rien poussé : la requête part comme avant.
    func test_whenTheSocketDeliveredNothing_aWriteReadsTheCount() async {
        let gateway = serving(9)

        await manager.ensureUnreadCount()

        let reads = await gateway.reads
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(coordinator.inAppNotificationUnread, 9)
    }

    func test_afterTheConnectionWasLost_aWriteReadsTheCount() async {
        let gateway = serving(9)
        coordinator.applyInAppNotificationCounts(total: 12, unread: 3)
        coordinator.counter.connectionLost()

        await manager.ensureUnreadCount()

        let reads = await gateway.reads
        XCTAssertEqual(reads, 1)
    }

    /// Le filet : une notification qui expire sort du compteur sans que la passerelle l'annonce.
    func test_aCountPushedLongAgo_isReadAgain() async {
        let gateway = serving(2)
        coordinator.counter.pushed(3, at: Date().addingTimeInterval(-NotificationCounterFreshness.liveWindow - 1))

        await manager.ensureUnreadCount()

        let reads = await gateway.reads
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(coordinator.inAppNotificationUnread, 2)
    }

    // MARK: - Au lancement

    func test_atLaunch_theCountPushedAtConnection_sparesTheRequest() async {
        let gateway = serving(9)
        let waiting = Task { await manager.awaitUnreadCount(patience: .milliseconds(200)) }
        _ = await cancellableSleep(for: .milliseconds(20))

        coordinator.applyInAppNotificationCounts(total: 5, unread: 5)
        await waiting.value

        let reads = await gateway.reads
        XCTAssertEqual(reads, 0)
        XCTAssertEqual(coordinator.inAppNotificationUnread, 5)
    }

    func test_atLaunch_anOlderGatewayThatPushesNothing_isAskedOnce() async {
        let gateway = serving(9)

        let toasts: NotificationToastManager = manager
        async let root: Void = toasts.awaitUnreadCount(patience: .milliseconds(20))
        async let session: Void = toasts.awaitUnreadCount(patience: .milliseconds(20))
        _ = await (root, session)

        let reads = await gateway.reads
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(coordinator.inAppNotificationUnread, 9)
    }

    func test_atLaunch_theCountOfTheCaughtUpList_sparesTheRequest() async {
        let gateway = serving(9)
        let waiting = Task { await manager.awaitUnreadCount(patience: .milliseconds(200)) }
        _ = await cancellableSleep(for: .milliseconds(20))

        manager.adoptUnreadCount(4, read: coordinator.counterReading)
        await waiting.value

        let reads = await gateway.reads
        XCTAssertEqual(reads, 0)
        XCTAssertEqual(coordinator.inAppNotificationUnread, 4)
    }

    // MARK: - L'ordre des réponses

    func test_aListReadBeforeAPush_doesNotOverwriteIt() {
        _ = serving(0)
        let reading = coordinator.counterReading
        coordinator.applyInAppNotificationCounts(total: 8, unread: 6)

        manager.adoptUnreadCount(5, read: reading)

        XCTAssertEqual(coordinator.inAppNotificationUnread, 6)
    }

    /// La réponse demandée pour le compte quitté n'écrit rien dans la cloche du suivant.
    func test_aListReadForThePreviousAccount_isDropped() {
        _ = serving(0)
        let reading = coordinator.counterReading
        coordinator.counter.forget()

        manager.adoptUnreadCount(5, read: reading)

        XCTAssertEqual(coordinator.inAppNotificationUnread, 0)
    }
}
