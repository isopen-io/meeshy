import XCTest
import UserNotifications
@testable import Meeshy
import MeeshySDK

/// La messagerie d'appel manqué (#21239) arrive sous le type `voicemail` aux iOS qui ont atteint leur plancher
/// (`PUSH_TYPE_FALLBACKS`). Elle doit faire tout ce que faisait le `new_message` qu'elle remplace : bulle
/// pré-enregistrée, accusé de remise, catégorie de message (réponse depuis la bannière), lecteur du vocal, style de
/// communication, toucher qui ouvre la conversation sur le vocal, révocation par conversation.
final class VoicemailNotificationTests: XCTestCase {

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    // MARK: - L'extension

    func test_voicemail_announcesAMessageArrival_andTriggersTheDeliveryReceipt() {
        XCTAssertTrue(NotificationPayloadHelpers.announcesMessageArrival("voicemail"))
        XCTAssertTrue(NotificationPayloadHelpers.isDeliveryReceiptType("voicemail"))
    }

    func test_voicemailWithItsTrack_unfoldsIntoTheAudioPlayer() {
        let userInfo: [AnyHashable: Any] = [
            "type": "voicemail", "conversationId": "c1", "messageId": "m1",
            "attachmentUrl": "https://gate.meeshy.me/a/v.m4a", "attachmentMimeType": "audio/mp4",
        ]
        XCTAssertEqual(
            NotificationDetailPolicy.refinedCategory("MEESHY_MESSAGE", type: "voicemail", userInfo: userInfo),
            NotificationDetailPolicy.audioCategory
        )
    }

    func test_theExtension_filesVoicemailUnderTheMessageCategory() throws {
        let nse = try source("MeeshyNotificationExtension/NotificationService.swift")
        let messageBranch = try XCTUnwrap(nse.range(of: "case \"new_message\","))
        let category = try XCTUnwrap(nse.range(of: "category = \"MEESHY_MESSAGE\"", range: messageBranch.upperBound..<nse.endIndex))
        XCTAssertTrue(nse[messageBranch.lowerBound..<category.lowerBound].contains("\"voicemail\""),
                      "la réponse et « marquer lu » depuis la bannière d'une messagerie")
    }

    func test_theExtension_drawsVoicemailAsACommunication() throws {
        let nse = try source("MeeshyNotificationExtension/NotificationService.swift")
        let set = try XCTUnwrap(nse.range(of: "communicationTypes: Set<String> = ["))
        let end = try XCTUnwrap(nse.range(of: "]", range: set.upperBound..<nse.endIndex))
        XCTAssertTrue(nse[set.upperBound..<end.lowerBound].contains("\"voicemail\""), "l'avatar de l'appelant sur la bannière")
    }

    func test_theVoicemailPreference_governsTheBannerAtDelivery() {
        let content = UNMutableNotificationContent()
        content.sound = .default
        var prefs = UserNotificationPreferences.defaults
        prefs.voicemailEnabled = false
        NSEPreferencesGate.apply(preferences: prefs, to: content, rawType: "voicemail")
        XCTAssertEqual(content.interruptionLevel, .passive)
    }

    // MARK: - L'application

    func test_aPulledVoicemailBanner_opensItsConversationAsAPeek() {
        XCTAssertEqual(PeekReadLaw.peekTarget(type: .voicemail, conversationId: "c1"), "c1")
    }

    func test_theTouch_opensTheConversationOnTheVoicemail_onIPhoneAndIPad() throws {
        for path in ["Meeshy/Features/Main/Views/RootNotificationNavigator.swift",
                     "Meeshy/Features/Main/Views/iPadRootView+Navigation.swift"] {
            let navigator = try source(path)
            let branch = try XCTUnwrap(navigator.range(of: "case .newMessage, .legacyNewMessage, .voicemail,"), path)
            let opens = try XCTUnwrap(navigator.range(of: ":", range: branch.upperBound..<navigator.endIndex), path)
            let body = navigator[opens.upperBound...].prefix(400)
            XCTAssertTrue(body.contains("openMessageNotification(ctx)") || body.contains("highlightMessageId: ctx.messageId"),
                          "\(path) : la branche des messages ouvre la conversation")
            XCTAssertTrue(navigator.contains("highlightMessageId: ctx.messageId"), "\(path) : en surlignant le vocal")
        }
    }

    func test_aConversationRevocation_removesABannerPostedUnderVoicemail() {
        let banner = DeliveredBanner(identifier: "n1", userInfo: ["type": "voicemail", "conversationId": "c1"])
        XCTAssertTrue(NotificationActionHandler.bannerBelongs(banner, to: NotificationReadScope.conversation(id: "c1")))
        XCTAssertFalse(NotificationActionHandler.bannerBelongs(banner, to: NotificationReadScope.conversation(id: "c2")))
    }
}
