import XCTest
import UserNotifications
@testable import Meeshy

/// **Une notification reçue sans compte actif n'affiche rien de son contenu** (#18942).
///
/// Une déconnexion faite hors ligne laisse les jetons push de l'appareil à la passerelle :
/// les bannières du compte quitté continuaient d'arriver, entières, sur l'écran verrouillé
/// d'un iPhone qui montre l'écran de connexion. L'extension échoue désormais fermé : sans
/// compte actif dans le groupe d'apps, la bannière ne porte qu'un libellé neutre.
final class NSESignedOutBannerTests: XCTestCase {

    private func makeContent() throws -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = "Bob"
        content.subtitle = "Les amis du métro"
        content.body = "Rendez-vous à 18 h devant la gare"
        content.threadIdentifier = "conversation:c1"
        content.categoryIdentifier = "MEESHY_MESSAGE"
        content.sound = .default
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("signed-out-\(UUID().uuidString).png")
        try Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).write(to: url)
        content.attachments = [try UNNotificationAttachment(identifier: "a1", url: url)]
        content.userInfo = [
            "type": "new_message", "notificationId": "n1", "conversationId": "c1", "messageId": "m1",
            "senderId": "u-bob", "senderDisplayName": "Bob", "senderAvatar": "https://gate.meeshy.me/a/bob.jpg",
            "conversationTitle": "Les amis du métro", "content": "Rendez-vous à 18 h devant la gare",
            "firstAttachmentUrl": "https://gate.meeshy.me/u/photo.jpg",
        ]
        return content
    }

    func test_hasActiveAccount_withoutAnId_isFalse() {
        XCTAssertFalse(NSEAttachmentPolicy.hasActiveAccount(nil))
        XCTAssertFalse(NSEAttachmentPolicy.hasActiveAccount(""))
        XCTAssertFalse(NSEAttachmentPolicy.hasActiveAccount("   "))
    }

    func test_hasActiveAccount_withAnId_isTrue() {
        XCTAssertTrue(NSEAttachmentPolicy.hasActiveAccount("6650f0c1a2b3c4d5e6f70812"))
    }

    func test_signedOut_showsOnlyTheNeutralBody_withoutSenderNorConversation() throws {
        let neutral = NSEAttachmentPolicy.signedOut(try makeContent(), neutralBody: "Nouvelle notification")

        XCTAssertEqual(neutral.body, "Nouvelle notification")
        XCTAssertEqual(neutral.title, "", "aucun nom d'expéditeur")
        XCTAssertEqual(neutral.subtitle, "", "aucun titre de conversation")
        XCTAssertEqual(neutral.threadIdentifier, "", "le regroupement par conversation la nommerait")
    }

    func test_signedOut_carriesNoAttachment() throws {
        let neutral = NSEAttachmentPolicy.signedOut(try makeContent(), neutralBody: "Nouvelle notification")

        XCTAssertTrue(neutral.attachments.isEmpty)
    }

    func test_signedOut_keepsNothingOfTheAccountInItsPayload() throws {
        let neutral = NSEAttachmentPolicy.signedOut(try makeContent(), neutralBody: "Nouvelle notification")

        let keys = Set(neutral.userInfo.keys.compactMap { $0 as? String })
        XCTAssertEqual(keys, ["notificationId", "notificationLocKey"],
                       "ni expéditeur, ni conversation, ni texte, ni URL : le compte suivant n'en hérite pas au toucher")
        XCTAssertEqual(neutral.userInfo["notificationLocKey"] as? String, NSEAttachmentPolicy.signedOutBannerLocKey)
    }

    func test_signedOut_offersNoQuickAction_andStaysQuiet() throws {
        let neutral = NSEAttachmentPolicy.signedOut(try makeContent(), neutralBody: "Nouvelle notification")

        XCTAssertEqual(neutral.categoryIdentifier, "", "répondre sans compte n'a pas de sens")
        XCTAssertNil(neutral.sound)
        XCTAssertEqual(neutral.interruptionLevel, .passive)
    }

    func test_signedOutBannerLocKey_isTranslatedInTheExtensionCatalog() throws {
        let catalogURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("MeeshyNotificationExtension/Localizable.xcstrings")
        let catalog = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(contentsOf: catalogURL)) as? [String: Any]
        )
        let strings = try XCTUnwrap(catalog["strings"] as? [String: Any])
        let entry = try XCTUnwrap(strings[NSEAttachmentPolicy.signedOutBannerLocKey] as? [String: Any])
        let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any])
        XCTAssertEqual(Set(localizations.keys), ["ar", "de", "en", "es", "fr", "it", "pt", "zh-Hans"])
    }

    /// Câblage (l'extension n'a pas d'hôte de test) : le compte actif se lit AVANT tout ce qui
    /// dépose, sonne ou enrichit — boîte sociale, alarme du Bring, préparation, enrichissement.
    func test_extension_checksTheActiveAccountBeforeAnythingElse() throws {
        let source = try String(contentsOf: URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("MeeshyNotificationExtension/NotificationService.swift"), encoding: .utf8)
        let code = AppSourceGuard.stripComments(source)
        let entry = try XCTUnwrap(code.range(of: "override func didReceive("))
        let body = code[entry.upperBound...]
        let check = try XCTUnwrap(body.range(of: "hasActiveAccount("))
        for later in ["SocialNotificationInbox", "ringBringAlarm(", "prepareBestAttempt(", "startEnrichment("] {
            let site = try XCTUnwrap(body.range(of: later), later)
            XCTAssertLessThan(check.lowerBound, site.lowerBound, "\(later) vient après la lecture du compte actif")
        }
        XCTAssertTrue(code.contains("signedOut("))
    }
}
