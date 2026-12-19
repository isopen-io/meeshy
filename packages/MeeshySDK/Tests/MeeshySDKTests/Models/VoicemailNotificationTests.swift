import XCTest
@testable import MeeshySDK

/// La messagerie d'appel manqué (#21180, #21239) : la passerelle persiste et pousse le type `voicemail` aux appareils
/// qui savent l'ouvrir. Un type connu du client, rangé parmi les messages sous l'icône de la messagerie, gouverné par
/// SA préférence (`voicemailEnabled`) et cadré comme un message de conversation.
final class VoicemailNotificationTests: XCTestCase {

    private func decode(_ json: String) throws -> APINotification {
        try JSONDecoder().decode(APINotification.self, from: Data(json.utf8))
    }

    private func voicemailJSON(title: String?) -> String {
        let titleField = title.map { #""title":"\#($0)","# } ?? ""
        return #"""
        {"id":"n1","userId":"me","type":"voicemail","priority":"normal",\#(titleField)
         "content":"Message après un appel manqué",
         "state":{"isRead":false,"readAt":null,"createdAt":"2026-12-01T08:00:00.000Z"},
         "context":{"conversationId":"c1","messageId":"m1"},
         "actor":{"id":"x42","username":"marie","displayName":"Marie","avatar":null}}
        """#
    }

    func test_rawValue_isTheServerType() {
        XCTAssertEqual(MeeshyNotificationType(rawValue: "voicemail"), .voicemail)
    }

    func test_decoding_keepsVoicemail_insteadOfFallingBackToSystem() throws {
        let notification = try decode(voicemailJSON(title: "Message de Marie après un appel manqué"))
        XCTAssertEqual(notification.notificationType, .voicemail)
        XCTAssertEqual(notification.formattedTitle, "Message de Marie après un appel manqué")
    }

    func test_withoutServedTitle_theFallbackNamesTheCallerAndTheMissedCall() throws {
        let title = try decode(voicemailJSON(title: nil)).formattedTitle
        XCTAssertTrue(title.contains("Marie"))
        XCTAssertNotEqual(title, try decode(voicemailJSON(title: nil).replacingOccurrences(of: "\"voicemail\"", with: "\"new_message\"")).formattedTitle)
    }

    func test_body_isTheServedSynthesis_likeAMessage() throws {
        XCTAssertEqual(try decode(voicemailJSON(title: nil)).formattedBody, "Message après un appel manqué")
    }

    func test_icon_isTheVoicemailTape_withTheMessageAccent() {
        XCTAssertEqual(MeeshyNotificationType.voicemail.systemIcon, "recordingtape")
        XCTAssertEqual(MeeshyNotificationType.voicemail.accentHex, MeeshyNotificationType.newMessage.accentHex)
    }

    func test_inAppToast_isFramedAsAConversationMessage() throws {
        let event = try JSONDecoder().decode(SocketNotificationEvent.self, from: Data("""
        {
            "id": "n2", "userId": "me", "type": "voicemail",
            "title": "Message de Marie après un appel manqué",
            "content": "Message après un appel manqué",
            "context": { "conversationId": "c1", "conversationType": "direct", "messageId": "m1" },
            "actor": { "id": "x42", "username": "marie", "displayName": "Marie" }
        }
        """.utf8))
        XCTAssertEqual(event.notificationType, .voicemail)
        XCTAssertEqual(event.bannerFraming, .conversation)
        XCTAssertEqual(event.bannerPresentation().body, "Message après un appel manqué")
    }

    func test_preference_isVoicemailEnabled_notNewMessageEnabled() {
        var prefs = UserNotificationPreferences.defaults
        prefs.newMessageEnabled = false
        XCTAssertTrue(prefs.isTypeEnabled(.voicemail))
        prefs.newMessageEnabled = true
        prefs.voicemailEnabled = false
        XCTAssertFalse(prefs.isTypeEnabled(.voicemail))
        XCTAssertFalse(prefs.allowsInAppBanner(type: .voicemail))
    }

    func test_focus_treatsVoicemailAsADirectMessage() {
        let focus = FocusFilterSnapshot(allowDirectMessages: false, allowCalls: true, isActive: true)
        XCTAssertFalse(focus.allows(type: .voicemail, isDirectConversation: true))
        XCTAssertTrue(FocusFilterSnapshot(allowDirectMessages: true, allowCalls: false, isActive: true)
            .allows(type: .voicemail, isDirectConversation: true))
    }
}
