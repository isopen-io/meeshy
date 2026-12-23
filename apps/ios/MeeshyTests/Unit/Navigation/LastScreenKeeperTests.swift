import XCTest
import Combine
import UIKit
import MeeshySDK
@testable import Meeshy

/// #26156 — l'app rouvre sur l'écran où on l'avait laissée.
@MainActor
final class LastScreenKeeperTests: XCTestCase {

    private final class StubLocks: ConversationLockProbing {
        nonisolated deinit {}
        var locked: Set<String> = []
        func mayBeLocked(_ conversationId: String) -> Bool { locked.contains(conversationId) }
    }

    private func makeDefaults() throws -> UserDefaults {
        let name = "LastScreenKeeperTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: name) }
        return defaults
    }

    private func makeKeeper(
        _ defaults: UserDefaults, userId: String? = "user-a", locked: Set<String> = []
    ) -> LastScreenKeeper {
        let locks = StubLocks()
        locks.locked = locked
        return LastScreenKeeper(defaults: defaults, currentUserId: { userId }, locks: locks)
    }

    private func makeConversation(_ id: String) -> Conversation {
        Conversation(id: id, identifier: id, type: .direct, title: "Test",
                     lastMessageAt: Date(), createdAt: Date(), updatedAt: Date())
    }

    // MARK: - Graver et relire

    func test_lastScreen_afterRelaunch_reopensTheConversation() throws {
        let defaults = try makeDefaults()
        let conversation = makeConversation("c1")
        makeKeeper(defaults).record(routes: [.conversation(conversation)], showsFeed: false)

        let screen = makeKeeper(defaults).lastScreen(conversations: [conversation])

        XCTAssertEqual(screen, LastScreen(routes: [.conversation(conversation)], showsFeed: false))
    }

    func test_lastScreen_whenTheFeedWasShown_reopensTheFeed() throws {
        let defaults = try makeDefaults()
        makeKeeper(defaults).record(routes: [], showsFeed: true)

        XCTAssertEqual(makeKeeper(defaults).lastScreen(conversations: []), LastScreen(routes: [], showsFeed: true))
    }

    func test_lastScreen_onTheList_restoresNothing() throws {
        let defaults = try makeDefaults()
        let keeper = makeKeeper(defaults)
        keeper.record(routes: [.settings], showsFeed: false)
        keeper.record(routes: [], showsFeed: false)

        XCTAssertNil(makeKeeper(defaults).lastScreen(conversations: []))
    }

    func test_storedRoute_everyPageAndTab_comesBackIdentical() {
        let pages = StoredRoute.Page.allCases.map(\.route)
        let tabs = PeopleTab.allCases.map { Route.contacts($0) } + DiscoveryTab.allCases.map { Route.peopleDiscovery($0) }
        let others: [Route] = [.communityDetail("m1"), .postDetail("p1"), .hashtagResults(tag: "paris")]

        for route in pages + tabs + others {
            XCTAssertEqual(StoredRoute(route)?.route { _ in nil }, route)
        }
    }

    func test_record_stopsAtTheFirstScreenThatCannotReopen() throws {
        let defaults = try makeDefaults()
        makeKeeper(defaults).record(routes: [.communityList, .communityCreate, .settings], showsFeed: false)

        XCTAssertEqual(makeKeeper(defaults).lastScreen(conversations: [])?.routes, [.communityList])
    }

    // MARK: - Ce qui ne se rouvre jamais

    func test_lastScreen_lockedConversation_staysBehindItsPin() throws {
        let defaults = try makeDefaults()
        let conversation = makeConversation("c1")
        makeKeeper(defaults).record(routes: [.conversation(conversation)], showsFeed: false)

        XCTAssertNil(makeKeeper(defaults, locked: ["c1"]).lastScreen(conversations: [conversation]))
    }

    func test_lastScreen_unknownConversation_restoresNothing() throws {
        let defaults = try makeDefaults()
        makeKeeper(defaults).record(routes: [.conversation(makeConversation("c1")), .settings], showsFeed: false)

        XCTAssertNil(makeKeeper(defaults).lastScreen(conversations: []))
    }

    func test_lastScreen_otherAccount_restoresNothing() throws {
        let defaults = try makeDefaults()
        makeKeeper(defaults).record(routes: [.settings], showsFeed: false)

        XCTAssertNil(makeKeeper(defaults, userId: "user-b").lastScreen(conversations: []))
    }

    func test_clear_forgetsTheScreen() throws {
        let defaults = try makeDefaults()
        let keeper = makeKeeper(defaults)
        keeper.record(routes: [.settings], showsFeed: false)
        keeper.clear()

        XCTAssertNil(keeper.lastScreen(conversations: []))
    }

    // MARK: - Proposer à la racine

    func test_offer_isTakenOnce() throws {
        let keeper = makeKeeper(try makeDefaults())
        keeper.record(routes: [.settings], showsFeed: false)
        keeper.offer(conversations: [], isInBackground: false)

        XCTAssertEqual(keeper.take()?.routes, [.settings])
        XCTAssertNil(keeper.take())
    }

    func test_offer_afterARestorationThatNeverHeld_startsFromTheList() throws {
        let defaults = try makeDefaults()
        let crashed = makeKeeper(defaults)
        crashed.record(routes: [.settings], showsFeed: false)
        crashed.offer(conversations: [], isInBackground: false)

        let next = makeKeeper(defaults)
        next.offer(conversations: [], isInBackground: false)

        XCTAssertNil(next.take(), "l'écran qui vient de faire tomber l'app ne se rouvre pas")
    }

    func test_offer_afterARestorationThatHeld_restoresAgain() throws {
        let defaults = try makeDefaults()
        let held = makeKeeper(defaults)
        held.record(routes: [.settings], showsFeed: false)
        held.offer(conversations: [], isInBackground: false)
        held.markProven()

        let next = makeKeeper(defaults)
        next.offer(conversations: [], isInBackground: false)

        XCTAssertEqual(next.take()?.routes, [.settings])
    }

    func test_offer_launchedInBackground_waitsForTheForeground() throws {
        let center = NotificationCenter()
        let keeper = makeKeeper(try makeDefaults())
        keeper.record(routes: [.settings], showsFeed: false)
        keeper.offer(conversations: [], isInBackground: true, center: center)
        XCTAssertNil(keeper.take())

        center.post(name: UIApplication.willEnterForegroundNotification, object: nil)

        XCTAssertEqual(keeper.take()?.routes, [.settings])
    }
}
