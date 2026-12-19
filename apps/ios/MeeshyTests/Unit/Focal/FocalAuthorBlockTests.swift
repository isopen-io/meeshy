// apps/ios/MeeshyTests/Unit/Focal/FocalAuthorBlockTests.swift

import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #24913 — la ligne de l'auteur d'un bloc : Répondre et Transférer agissent sur
/// l'en-tête au toucher, et l'appui long nomme chaque message du bloc par son
/// début ; Transférer y ajoute « Tout », qui ouvre l'écran de partage avec le bloc.
@MainActor
final class FocalAuthorBlockTests: XCTestCase {

    private static let base = Date(timeIntervalSince1970: 1_700_000_000)

    // MARK: - Le bloc qui COMMENCE à l'en-tête

    func test_membersStartingAt_head_takesTheWholeRunOfItsAuthor() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 1),
            Self.record("a3", sender: "A", at: 2),
            Self.record("b1", sender: "B", at: 3),
        ]

        XCTAssertEqual(MessageGroupRules.members(startingAt: 0, in: records).map(\.localId), ["a1", "a2", "a3"],
                       "le bloc se lit dans l'ordre du fil, l'en-tête d'abord, jusqu'au premier autre auteur")
        XCTAssertEqual(MessageGroupRules.members(startingAt: 3, in: records).map(\.localId), ["b1"])
    }

    func test_membersStartingAt_outOfRange_isEmpty() {
        XCTAssertTrue(MessageGroupRules.members(startingAt: 4, in: [Self.record("a1", sender: "A", at: 0)]).isEmpty)
    }

    func test_membersStartingAt_isTheMirrorOfMembersEndingAt() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 1),
            Self.record("b1", sender: "B", at: 2),
        ]

        XCTAssertEqual(MessageGroupRules.members(startingAt: 0, in: records).map(\.localId),
                       MessageGroupRules.members(endingAt: 1, in: records).reversed().map(\.localId))
    }

    // MARK: - Le début d'un message

    func test_excerpt_collapsesLinesAndSpaces() {
        XCTAssertEqual(FocalAuthorBlock.excerpt("  Bonjour\n\n  tout   le monde \t"), "Bonjour tout le monde")
    }

    func test_excerpt_longText_isCutWithAnEllipsis() {
        let excerpt = FocalAuthorBlock.excerpt(String(repeating: "a", count: 200))

        XCTAssertEqual(excerpt.count, FocalAuthorBlock.excerptLength)
        XCTAssertTrue(excerpt.hasSuffix("…"))
    }

    func test_excerpt_shortText_isKeptWhole() {
        XCTAssertEqual(FocalAuthorBlock.excerpt("Salut"), "Salut")
    }

    func test_excerpt_empty_namesAMessage() {
        XCTAssertEqual(FocalAuthorBlock.excerpt(" \n "), FocalAuthorBlock.untitled)
        XCTAssertFalse(FocalAuthorBlock.untitled.isEmpty)
    }

    // MARK: - Le menu de l'appui long

    func test_forwardChoices_offerAllFirst_thenEachMessage() {
        let choices = FocalAuthorBlock.choices(.forward, of: Self.members)

        XCTAssertEqual(choices.first, FocalBlockChoice(title: FocalAuthorBlock.allTitle, ids: ["m1", "m2", "m3"]),
                       "« Tout » ouvre l'écran de partage avec tout le bloc")
        XCTAssertEqual(choices.dropFirst().map(\.ids), [["m1"], ["m2"], ["m3"]])
        XCTAssertEqual(choices.dropFirst().map(\.title), ["Premier", "Deuxième", "Troisième"])
    }

    func test_replyChoices_haveNoAll_oneMessageEach() {
        let choices = FocalAuthorBlock.choices(.reply, of: Self.members)

        XCTAssertEqual(choices.map(\.ids), [["m1"], ["m2"], ["m3"]], "on répond à UN message, jamais au bloc")
    }

    func test_choices_leaveOutWhatTheLawRefuses() {
        let members = [
            FocalBlockMember(id: "m1", excerpt: "Premier", canReply: true, canForward: true),
            FocalBlockMember(id: "vu-une-fois", excerpt: "👁️ 🖼️", canReply: true, canForward: false),
            FocalBlockMember(id: "m3", excerpt: "Troisième", canReply: false, canForward: true),
        ]

        XCTAssertEqual(FocalAuthorBlock.choices(.forward, of: members).map(\.ids), [["m1", "m3"], ["m1"], ["m3"]],
                       "« Tout » ne transfère que ce que la loi laisse sortir")
        XCTAssertEqual(FocalAuthorBlock.choices(.reply, of: members).map(\.ids), [["m1"], ["vu-une-fois"]])
    }

    func test_forwardChoices_withASingleForwardableMessage_haveNoAll() {
        let members = [
            FocalBlockMember(id: "m1", excerpt: "Premier", canReply: true, canForward: true),
            FocalBlockMember(id: "m2", excerpt: "Deuxième", canReply: true, canForward: false),
        ]

        XCTAssertEqual(FocalAuthorBlock.choices(.forward, of: members).map(\.ids), [["m1"]])
    }

    func test_menu_opensOnlyForABlockOfSeveralMessages() {
        XCTAssertFalse(FocalAuthorBlock.opensMenu(blockSize: 1), "un bloc d'un seul message n'a pas de menu à ouvrir")
        XCTAssertTrue(FocalAuthorBlock.opensMenu(blockSize: 2))
    }

    // MARK: - VoiceOver

    func test_accessibilityChoices_nameTheVerbAndTheMessage() {
        let reply = FocalAuthorBlock.accessibilityChoices(.reply, of: Self.members)
        let forward = FocalAuthorBlock.accessibilityChoices(.forward, of: Self.members)

        XCTAssertEqual(reply.count, 3)
        XCTAssertTrue(reply[0].title.contains("Premier"))
        XCTAssertNotEqual(reply[0].title, "Premier", "VoiceOver dit le verbe avec le message")
        XCTAssertEqual(forward.count, 4)
        XCTAssertEqual(forward[0].ids, ["m1", "m2", "m3"])
        XCTAssertEqual(forward[0].title, FocalAuthorBlock.accessibilityAllTitle)
    }

    // MARK: - L'offre remise à l'en-tête

    func test_offer_tap_actsOnTheHead_choiceActsOnTheChosenMessages() {
        var replied: [String] = []
        var forwarded: [[String]] = []
        let offer = FocalAuthorBlockOffer(
            headId: "m1", size: 3, members: { Self.members },
            reply: { replied.append($0) }, forward: { forwarded.append($0) }
        )

        offer.performPrimary(.reply)
        offer.performPrimary(.forward)
        offer.perform(.reply, ids: ["m2"])
        offer.perform(.forward, ids: ["m1", "m2", "m3"])

        XCTAssertEqual(replied, ["m1", "m2"])
        XCTAssertEqual(forwarded, [["m1"], ["m1", "m2", "m3"]])
    }

    // MARK: - L'écran de partage reçoit le bloc

    func test_composerForward_posesTheFirstMessage_andTheRestInThreadOrder() {
        var state = ConversationComposerState()
        state.forwardPieceId = "piece-oubliee"

        XCTAssertTrue(state.forward([Self.message("m1"), Self.message("m2"), Self.message("m3")]))

        XCTAssertEqual(state.forwardMessage?.id, "m1")
        XCTAssertEqual(state.forwardAdditionalMessages.map(\.id), ["m2", "m3"])
        XCTAssertNil(state.forwardPieceId, "le bloc part entier, jamais une pièce restée d'un transfert précédent")
    }

    func test_composerForward_nothingToSend_opensNothing() {
        var state = ConversationComposerState()

        XCTAssertFalse(state.forward([]))
        XCTAssertFalse(state.forward([Self.message("vu-une-fois", viewOnce: true)]))
        XCTAssertNil(state.forwardMessage)
    }

    // MARK: - Fabriques

    private static let members = [
        FocalBlockMember(id: "m1", excerpt: "Premier", canReply: true, canForward: true),
        FocalBlockMember(id: "m2", excerpt: "Deuxième", canReply: true, canForward: true),
        FocalBlockMember(id: "m3", excerpt: "Troisième", canReply: true, canForward: true),
    ]

    private static func message(_ id: String, viewOnce: Bool = false) -> Message {
        var message = Message(id: id, conversationId: "c1", senderId: "A", content: "texte \(id)",
                              createdAt: base, updatedAt: base)
        message.isViewOnce = viewOnce
        return message
    }

    private static func record(_ localId: String, sender: String, at seconds: TimeInterval) -> MessageRecord {
        let createdAt = base.addingTimeInterval(seconds)
        return MessageRecord(
            localId: localId, serverId: nil, conversationId: "c1", senderId: sender,
            content: "message \(localId)", originalLanguage: "fr", messageType: "text", messageSource: "user",
            contentType: "text", state: .sent, retryCount: 0, lastError: nil, isEncrypted: false,
            encryptionMode: nil, encryptedPayload: nil, replyToId: nil, storyReplyToId: nil, forwardedFromId: nil,
            forwardedFromConversationId: nil, replyToJson: nil, forwardedFromJson: nil, expiresAt: nil,
            effectFlags: 0, maxViewOnceCount: nil, viewOnceCount: 0, isEdited: false, editedAt: nil,
            deletedAt: nil, pinnedAt: nil, pinnedBy: nil, senderName: nil,
            senderUsername: nil, senderColor: nil, senderAvatarURL: nil, deliveredCount: 0, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil, createdAt: createdAt, sentAt: nil, deliveredAt: nil,
            readAt: nil, updatedAt: createdAt, attachmentsJson: nil, reactionsJson: nil, reactionCount: 0,
            currentUserReactionsJson: nil, mentionedUsersJson: nil, cachedBubbleWidth: nil,
            cachedBubbleHeight: nil, cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil, layoutVersion: 0, layoutMaxWidth: nil, changeVersion: 0
        )
    }
}
