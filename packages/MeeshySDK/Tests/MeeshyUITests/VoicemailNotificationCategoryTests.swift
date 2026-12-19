import XCTest
@testable import MeeshySDK
@testable import MeeshyUI

/// La ligne de cloche d'une messagerie d'appel manqué (#21239) se range parmi les MESSAGES : elle annonce un vocal à
/// écouter, que l'ouverture consomme, comme tout message.
@MainActor
final class VoicemailNotificationCategoryTests: XCTestCase {

    func test_voicemail_isFiledWithMessages_notWithCalls() {
        XCTAssertTrue(NotificationCategory.messages.matchingTypes.contains(.voicemail))
        XCTAssertFalse(NotificationCategory.calls.matchingTypes.contains(.voicemail))
    }

    func test_theMessagesQuery_asksTheGatewayForVoicemail() {
        XCTAssertTrue(NotificationCategory.messages.serverQuery.types.contains("voicemail"))
        XCTAssertTrue(NotificationCategory.all.serverQuery.hideReadTypes.contains("voicemail"))
    }
}
