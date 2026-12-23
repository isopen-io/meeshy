import XCTest
import MeeshyE2EE
import MeeshySDK
@testable import Meeshy

/// Le fil pose le clair que CET appareil a déchiffré ou écrit, et seulement à
/// SA place (#3707) : un serveur compromis qui range un chiffré sous un autre
/// message, une autre conversation ou un autre auteur n'obtient qu'une bulle
/// scellée.
final class EndToEndThreadPlaintextsTests: XCTestCase {
    private let conversationId = "00000000000000000000cd01"
    private let peer = "00000000000000000000cd77"

    private func sealed(id: String = "m1", clientMessageId: String? = "cid_1", senderUserId: String? = nil) -> MeeshyMessage {
        MeeshyMessage(
            id: id, clientMessageId: clientMessageId, conversationId: conversationId, senderId: "p1",
            content: E2EEWire.contentPlaceholder, isEncrypted: true, encryptionMode: "e2ee", senderUserId: senderUserId ?? peer,
            isMe: senderUserId == "me"
        )
    }

    private func content(_ text: String, conversation: String? = nil, clientMessageId: String? = "cid_1", language: String? = "es") -> E2EEContent {
        E2EEContent(text: text, language: language, replyTo: nil, conversationId: conversation ?? conversationId, clientMessageId: clientMessageId, sentAt: Date())
    }

    func test_aMessageOpenedOnThisDevice_readsItsPlaintext_inItsLanguage() {
        var messages = [sealed()]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Hola"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].content, "Hola")
        XCTAssertTrue(messages[0].isContentDecryptedOnDevice, "la traduction sur l'appareil reconnaît ce clair")
        XCTAssertEqual(messages[0].originalLanguage, "es")
    }

    func test_myOwnMessage_isFoundUnderItsClientIdentifier_beforeTheServerOne() {
        var messages = [sealed(id: "srv1", senderUserId: "me")]

        EndToEndThreadPlaintexts.apply(["cid_1": .readable(content("Moi"), senderUserId: "me")], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].content, "Moi")
    }

    // MARK: - #26120 — la story citée vient du chiffré

    private func storyReply(to storyId: String?) -> E2EEContent {
        E2EEContent(text: "Bravo", language: "fr", replyTo: nil, conversationId: conversationId, clientMessageId: "cid_1",
                    sentAt: Date(), storyReplyTo: storyId)
    }

    func test_aSealedStoryReply_citesItsStory() {
        var messages = [sealed()]

        EndToEndThreadPlaintexts.apply(["m1": .readable(storyReply(to: "s1"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].storyReplyToId, "s1")
        XCTAssertEqual(messages[0].replyTo?.messageId, "s1")
        XCTAssertEqual(messages[0].replyTo?.isStoryReply, true)
        XCTAssertEqual(messages[0].replyTo?.opensQuotedTarget, true)
    }

    func test_aSealedStoryReply_overridesTheStoryTheServerNames_andKeepsARicherCitationOfTheSameOne() {
        var forged = sealed()
        forged.replyTo = .unavailableStory(storyId: "s9")
        var mine = sealed(id: "m2")
        mine.replyTo = ReplyReference(messageId: "s1", authorName: "Alice", previewText: "Plage", isStoryReply: true)
        var messages = [forged, mine]
        let entry = E2EEPlaintextEntry.readable(storyReply(to: "s1"), senderUserId: peer)

        EndToEndThreadPlaintexts.apply(["m1": entry, "m2": entry], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].replyTo?.messageId, "s1")
        XCTAssertEqual(messages[1].replyTo?.previewText, "Plage")
    }

    /// Un client antérieur ne scelle pas la cible : la citation servie reste.
    func test_anEarlierSender_keepsTheServedCitation() {
        var served = sealed()
        served.replyTo = .unavailableStory(storyId: "s1")
        var messages = [served]

        EndToEndThreadPlaintexts.apply(["m1": .readable(storyReply(to: nil), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].replyTo?.messageId, "s1")
    }

    func test_aPlaintextOfAnotherConversation_staysSealed() {
        var messages = [sealed()]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Ailleurs", conversation: "other"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].content, E2EEWire.contentPlaceholder)
        XCTAssertFalse(messages[0].isContentDecryptedOnDevice)
    }

    func test_aPlaintextOfAnotherAuthor_staysSealed() {
        var messages = [sealed(senderUserId: "me")]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Usurpé"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertFalse(messages[0].isContentDecryptedOnDevice, "le serveur ne m'attribue pas le message de mon correspondant")
    }

    /// Une ligne GRDB d'un pair ne porte pas `senderUserId` (`MessageRecord.toMessage`
    /// ne le pose que pour le lecteur) : son auteur annoncé est son `senderId`,
    /// l'utilisateur résolu à l'ingestion. Un serveur qui présente MON message
    /// comme celui du pair n'obtient qu'une bulle scellée (#11232, #12757).
    func test_aStoreRowWithoutSenderUserId_isJudgedByItsSenderId() {
        var messages = [storeRow(senderId: peer)]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Moi"), senderUserId: "me")], to: &messages, conversationId: conversationId)

        XCTAssertFalse(messages[0].isContentDecryptedOnDevice, "mon clair n'est jamais attribué à mon correspondant")
        XCTAssertEqual(messages[0].content, E2EEWire.contentPlaceholder)
    }

    func test_aStoreRowOfThePeer_opensUnderItsSenderId() {
        var messages = [storeRow(senderId: peer)]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Hola"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].content, "Hola")
    }

    func test_aMessageWithoutAnyAnnouncedAuthor_staysSealed() {
        var messages = [storeRow(senderId: "")]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Hola"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertFalse(messages[0].isContentDecryptedOnDevice)
    }

    private func storeRow(senderId: String) -> MeeshyMessage {
        MeeshyMessage(
            id: "m1", clientMessageId: "cid_1", conversationId: conversationId, senderId: senderId,
            content: E2EEWire.contentPlaceholder, isEncrypted: true, encryptionMode: "e2ee"
        )
    }

    func test_aPlaintextWrittenForAnotherMessage_staysSealed() {
        var messages = [sealed(clientMessageId: "cid_2")]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Autre"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertFalse(messages[0].isContentDecryptedOnDevice)
    }

    func test_anUndecryptableMessage_staysSealed() {
        var messages = [sealed()]

        EndToEndThreadPlaintexts.apply(["m1": .undecryptable], to: &messages, conversationId: conversationId)

        XCTAssertEqual(messages[0].content, E2EEWire.contentPlaceholder)
    }

    func test_onlySealedMessages_areLookedUp() {
        let clear = MeeshyMessage(id: "m2", conversationId: conversationId, senderId: "p1", content: "clair")

        XCTAssertEqual(EndToEndThreadPlaintexts.lookupKeys(of: [sealed(), clear]), ["m1", "cid_1"])
    }

    /// Audit #12916 — un avis système n'est la parole de personne : aucun clair ne s'y pose.
    func test_aPlaintextServedUnderASystemLine_staysSealed() {
        var system = sealed()
        system.messageSource = .system
        var messages = [system]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Oui"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertFalse(messages[0].isContentDecryptedOnDevice)
    }

    /// Audit #12916 — une ligne dont l'auteur n'est que l'identifiant brut du
    /// magasin (`senderId`) se juge sur lui : un autre auteur reste scellé.
    func test_aStoreRowOfAnotherAuthor_staysSealed() {
        let row = MeeshyMessage(
            id: "m1", conversationId: conversationId, senderId: "00000000000000000000cc33",
            content: E2EEWire.contentPlaceholder, isEncrypted: true, encryptionMode: "e2ee"
        )
        var messages = [row]

        EndToEndThreadPlaintexts.apply(["m1": .readable(content("Oui"), senderUserId: peer)], to: &messages, conversationId: conversationId)

        XCTAssertFalse(messages[0].isContentDecryptedOnDevice)
    }

}
