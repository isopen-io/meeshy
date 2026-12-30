import Combine
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #26800 — la cloche se lit sans code : la ligne d'une conversation protégée ne dit ni qui, ni où, ni quoi.
@MainActor
final class NotificationListProtectionTests: XCTestCase {

    private func makeSUT(_ locks: DeclaredKernelChats, center: NotificationCenter = NotificationCenter()) -> NotificationListViewModel {
        NotificationListViewModel(service: MockNotificationListService(), feed: MockNotificationFeed(), locks: locks, notificationCenter: center)
    }

    private func notification(type: String = "new_message", conversationId: String?) -> APINotification {
        APINotification(
            id: "n1", userId: "me", type: type, priority: nil, title: "Awa", content: "On se voit dimanche", actor: nil,
            context: NotificationContext(conversationId: conversationId, conversationTitle: "Famille", conversationType: "group"),
            metadata: nil, state: NotificationState(isRead: false, readAt: nil, createdAt: "2026-12-29T10:00:00.000Z", expiresAt: nil),
            delivery: nil
        )
    }

    func test_protectedTitle_forAProtectedConversation_isNeutral_whateverTheType() {
        let sut = makeSUT(DeclaredKernelChats(["c1"]))

        ["new_message", "user_mentioned", "message_reaction", "missed_call", "member_joined"].forEach {
            XCTAssertEqual(sut.protectedTitle(for: notification(type: $0, conversationId: "c1")), ProtectedConversationName.neutral, $0)
        }
    }

    func test_protectedTitle_forAnOrdinaryConversation_orNone_isNil() {
        let sut = makeSUT(DeclaredKernelChats(["c1"]))

        XCTAssertNil(sut.protectedTitle(for: notification(conversationId: "c2")))
        XCTAssertNil(sut.protectedTitle(for: notification(type: "post_like", conversationId: nil)))
    }

    /// Le code posé, ou retiré, pendant que la cloche est ouverte : la ligne change sans attendre un rechargement.
    func test_aChangeOfLock_redrawsTheOpenList() async {
        let locks = DeclaredKernelChats(), center = NotificationCenter()
        let sut = makeSUT(locks, center: center)
        let redrawn = expectation(description: "la liste se redessine")
        redrawn.assertForOverFulfill = false
        let watch = sut.objectWillChange.sink { redrawn.fulfill() }

        locks.ids = ["c1"]
        center.post(name: .conversationContentLocksDidChange, object: nil)

        await fulfillment(of: [redrawn], timeout: 2)
        watch.cancel()
        XCTAssertEqual(sut.protectedTitle(for: notification(conversationId: "c1")), ProtectedConversationName.neutral)
    }
}
