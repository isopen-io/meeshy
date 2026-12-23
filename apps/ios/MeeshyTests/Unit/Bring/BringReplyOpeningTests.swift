import XCTest
@testable import Meeshy
import MeeshySDK

/// La réponse à mon Bring (#26042) : toucher sa notification ouvre la conversation où elle s'est inscrite, depuis le
/// push comme depuis la liste ; la réponse à « Tu vas bien ? », sans conversation, garde son chemin.
@MainActor
final class BringReplyOpeningTests: XCTestCase {

    private func pushContext(_ extra: [AnyHashable: Any] = [:]) -> RootView.NotificationNavContext {
        let base: [AnyHashable: Any] = ["type": "wellbeing_answered", "userId": "mina", "checkKind": "wellbeing", "notificationId": "n1"]
        return RootView.NotificationNavContext(from: NotificationPayload(userInfo: base.merging(extra) { $1 }))
    }

    func test_pushAnsweringMyBring_opensTheConversation() {
        let sut = pushContext(["checkVia": "bring", "bringReply": "coming", "conversationId": "c1"])
        XCTAssertEqual(sut.bringReplyConversationId, "c1")
    }

    func test_wellbeingAnswer_withoutAConversation_keepsItsOwnPath() {
        XCTAssertNil(pushContext().bringReplyConversationId)
        XCTAssertNil(pushContext(["conversationId": ""]).bringReplyConversationId)
    }

    func test_listRow_opensTheConversation() throws {
        let json = """
        {"id":"n1","userId":"me","type":"wellbeing_answered","title":"Mina répond à ton Bring","content":"J’arrive",
         "context":{"conversationId":"c1"},"metadata":{"action":"view_conversation","userId":"mina"},
         "state":{"isRead":false,"readAt":null,"createdAt":"2026-12-23T10:00:00.000Z"}}
        """
        let row = try JSONDecoder().decode(APINotification.self, from: Data(json.utf8))
        XCTAssertEqual(RootView.NotificationNavContext(from: row).bringReplyConversationId, "c1")
    }

    func test_anotherType_isUntouched() {
        XCTAssertNil(BringReplyOpening.conversationId(type: "new_message", conversationId: "c1"))
    }
}
