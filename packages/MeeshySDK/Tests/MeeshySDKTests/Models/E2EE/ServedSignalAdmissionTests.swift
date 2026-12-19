import XCTest
@testable import MeeshySDK

/// #24408 — ce que la passerelle annonce en clair (réaction, épingle) ne
/// s'applique jamais à une ligne scellée ni à une conversation apprise chiffrée
/// de bout en bout. Modèle de menace : serveur compromis.
final class ServedSignalAdmissionTests: XCTestCase {

    func test_sealsRow_endToEndMode_isSealed() {
        XCTAssertTrue(ServedSignalAdmission.sealsRow(isEncrypted: true, encryptionMode: "e2ee", content: "bonjour"))
    }

    func test_sealsRow_encryptedWithoutAnnouncedMode_isSealed() {
        XCTAssertTrue(ServedSignalAdmission.sealsRow(isEncrypted: true, encryptionMode: nil, content: "bonjour"))
        XCTAssertTrue(ServedSignalAdmission.sealsRow(isEncrypted: true, encryptionMode: "", content: "bonjour"))
    }

    func test_sealsRow_unknownMode_isSealed() {
        XCTAssertTrue(ServedSignalAdmission.sealsRow(isEncrypted: true, encryptionMode: "mls", content: "bonjour"))
    }

    func test_sealsRow_serverReadableModes_stayOpen() {
        XCTAssertFalse(ServedSignalAdmission.sealsRow(isEncrypted: true, encryptionMode: "server", content: "bonjour"))
        XCTAssertFalse(ServedSignalAdmission.sealsRow(isEncrypted: true, encryptionMode: "hybrid", content: "bonjour"))
    }

    func test_sealsRow_clearRow_staysOpen() {
        XCTAssertFalse(ServedSignalAdmission.sealsRow(isEncrypted: false, encryptionMode: nil, content: "bonjour"))
        XCTAssertFalse(ServedSignalAdmission.sealsRow(isEncrypted: false, encryptionMode: nil, content: "[Encrypted]"))
    }

    func test_sealsRow_sealedLiteralOnAnEncryptedRow_isSealedWhateverTheMode() {
        XCTAssertTrue(ServedSignalAdmission.sealsRow(isEncrypted: true, encryptionMode: "server", content: "[Encrypted]"))
    }

    func test_sealsRow_messageDecryptedOnThisDevice_isSealedWhateverItsLabels() {
        var message = TestFactories.makeMessage(id: "m1", conversationId: "c1")
        XCTAssertFalse(ServedSignalAdmission.sealsRow(message))
        message.adoptDecryptedContent("bonjour")
        XCTAssertTrue(ServedSignalAdmission.sealsRow(message))
    }

    func test_applies_clearRowInAClearConversation_passes() {
        XCTAssertTrue(ServedSignalAdmission.applies(conversationSealed: false, rowSealed: false))
    }

    func test_applies_sealedRow_isRefused() {
        XCTAssertFalse(ServedSignalAdmission.applies(conversationSealed: false, rowSealed: true))
    }

    func test_applies_clearRowOfALearnedEndToEndConversation_isRefused() {
        XCTAssertFalse(ServedSignalAdmission.applies(conversationSealed: true, rowSealed: false))
    }

    func test_applies_unknownRow_followsItsConversation() {
        XCTAssertTrue(ServedSignalAdmission.applies(conversationSealed: false, rowSealed: nil))
        XCTAssertFalse(ServedSignalAdmission.applies(conversationSealed: true, rowSealed: nil))
    }

    func test_conversationGate_listedEndToEnd_isRefused_serverReadableAndUnknownPass() {
        var sealed = TestFactories.makeConversation(id: "c-sealed")
        sealed.encryptionMode = "e2ee"
        var server = TestFactories.makeConversation(id: "c-server")
        server.encryptionMode = "server"
        let listed = [sealed, server, TestFactories.makeConversation(id: "c-clear")]

        XCTAssertFalse(ServedSignalConversationGate.admits("c-sealed", listed: listed))
        XCTAssertTrue(ServedSignalConversationGate.admits("c-server", listed: listed))
        XCTAssertTrue(ServedSignalConversationGate.admits("c-clear", listed: listed))
        XCTAssertTrue(ServedSignalConversationGate.admits("c-absente", listed: listed))
    }

    func test_toMessage_sealedPage_carriesNeitherServedReactionsNorServedPin() throws {
        let sealed = try servedPage(mode: "e2ee").toMessage(currentUserId: "u-me")
        XCTAssertTrue(sealed.reactions.isEmpty)
        XCTAssertNil(sealed.pinnedAt)
        XCTAssertNil(sealed.pinnedBy)
        XCTAssertNil(sealed.attachments.first?.reactionSummary)
    }

    func test_toMessage_serverReadablePage_keepsServedReactionsAndPin() throws {
        let open = try servedPage(mode: "server").toMessage(currentUserId: "u-me")
        XCTAssertEqual(open.reactions.map(\.emoji), ["👍"])
        XCTAssertNotNil(open.pinnedAt)
        XCTAssertEqual(open.pinnedBy, "u-forge")
        XCTAssertEqual(open.attachments.first?.reactionSummary, ["🔥": 2])
    }

    private func servedPage(mode: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
        {"id":"srv_1","conversationId":"c1","senderId":"u-peer","content":"","isEncrypted":true,
         "encryptionMode":"\(mode)","messageType":"text","messageSource":"user",
         "reactionSummary":{"👍":1},"reactionCount":1,
         "attachments":[{"id":"att_1","reactionSummary":{"🔥":2}}],"pinnedAt":"2026-12-18T10:00:00.000Z","pinnedBy":"u-forge",
         "createdAt":"2026-12-18T09:00:00.000Z","updatedAt":"2026-12-18T09:00:00.000Z"}
        """.utf8))
    }
}
