// apps/ios/MeeshyTests/Unit/Focal/MessageGroupFlagCarrierTests.swift

import XCTest
import GRDB
@testable import Meeshy
@testable import MeeshySDK

/// #24663 — les drapeaux d'un groupe se posent sur son DERNIER message TRADUISIBLE, et le choix touche tout le
/// groupe même quand ses messages ont un id serveur. #24664 — un message supprimé ne garde plus la tête du
/// groupe de son auteur. Dans les deux cas, les voisins se redessinent.
@MainActor
final class MessageGroupFlagCarrierTests: XCTestCase {

    private static let base = Date(timeIntervalSince1970: 1_700_000_000)

    // MARK: - Le porteur des drapeaux

    func test_carrier_groupEndingWithASticker_isTheLastTranslatableMessage() {
        let records = [
            Self.record("t1", sender: "A", at: 0),
            Self.record("t2", sender: "A", at: 1),
            Self.record("sticker", sender: "A", at: 2),
        ]
        let translatable: (MessageRecord) -> Bool = { $0.localId != "sticker" }

        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records, isTranslatable: translatable))
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 1, in: records, isTranslatable: translatable),
                      "le dernier message traduisible porte les drapeaux quand un sticker ferme le groupe")
        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 2, in: records, isTranslatable: translatable),
                       "un sticker n'a rien à traduire")
    }

    func test_carrier_translatableTail_staysTheTail() {
        let records = [Self.record("t1", sender: "A", at: 0), Self.record("t2", sender: "A", at: 1)]

        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records) { _ in true })
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 1, in: records) { _ in true })
    }

    func test_carrier_isScopedToItsGroup_anotherAuthorDoesNotStealIt() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a-emoji", sender: "A", at: 1),
            Self.record("b1", sender: "B", at: 2),
        ]
        let translatable: (MessageRecord) -> Bool = { $0.localId != "a-emoji" }

        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records, isTranslatable: translatable))
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 2, in: records, isTranslatable: translatable))
    }

    // MARK: - Un message supprimé n'est plus une prise de parole

    func test_deletedFirstMessage_letsTheNextOneHeadTheGroup() {
        let records = [
            Self.record("deleted", sender: "A", at: 0, deleted: true),
            Self.record("next", sender: "A", at: 1),
        ]
        let candidate = MessageRowGrouping.candidate(of: records[1])

        XCTAssertTrue(MessageRowGrouping.isFirstInGroup(candidate, at: 1, in: records),
                      "le message qui suit un message supprimé porte l'avatar et le nom de l'auteur")
    }

    func test_deletedLastMessage_letsThePreviousOneCloseTheGroup() {
        let records = [
            Self.record("previous", sender: "A", at: 0),
            Self.record("deleted", sender: "A", at: 1, deleted: true),
        ]

        XCTAssertTrue(MessageRowGrouping.isLastInGroup(MessageRowGrouping.candidate(of: records[0]), at: 0, in: records))
    }

    /// Un silence de trois minutes (#25144) coupe le groupe : chaque suite a
    /// SON porteur, le dernier message traduisible de SA suite.
    func test_carrier_aSilenceOfThreeMinutes_givesEachRunItsOwnCarrier() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 60),
            Self.record("a3", sender: "A", at: 60 + 180),
        ]

        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records) { _ in true })
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 1, in: records) { _ in true },
                      "la première suite se termine avant le silence : son dernier message porte les drapeaux")
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 2, in: records) { _ in true },
                      "la suite d'après le silence porte les siens")
    }

    // MARK: - Ce qui se redessine

    func test_redrawScope_aDeletion_redrawsTheAuthorsWholeRun() {
        let records = [
            Self.record("b0", sender: "B", at: 0),
            Self.record("a1", sender: "A", at: 1, deleted: true),
            Self.record("a2", sender: "A", at: 2),
            Self.record("a3", sender: "A", at: 3),
            Self.record("b4", sender: "B", at: 4),
        ]

        XCTAssertEqual(MessageGroupRules.redrawScope(touching: [1], in: records).map(\.localId), ["a1", "a2", "a3"])
    }

    /// La portée du redessin ignore le silence À DESSEIN : un sur-ensemble de
    /// toute suite que la loi peut former, jamais une rangée de moins.
    func test_redrawScope_aSilenceOfThreeMinutes_stillCoversTheWholeSameSpeakerRun() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 60),
            Self.record("a3", sender: "A", at: 60 + 180),
        ]

        XCTAssertEqual(MessageGroupRules.redrawScope(touching: [0], in: records).map(\.localId), ["a1", "a2", "a3"])
    }

    func test_groupNeighbors_anArrival_redrawsTheFormerTail() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 1),
            Self.record("a3-new", sender: "A", at: 2),
        ]
        let baseline: [String: Int64] = ["a1": 0, "a2": 0]
        let present: Set<MessageListItem> = [.message(localId: "a1"), .message(localId: "a2")]

        let neighbors = MessageListSnapshotPrep.groupNeighbors(records: records, baseline: baseline, presentIn: present)

        XCTAssertEqual(Set(neighbors), present, "l'ancienne queue perd sa fin de groupe, peut-être ses drapeaux")
    }

    func test_groupNeighbors_nothingMoved_redrawsNothing() {
        let records = [Self.record("a1", sender: "A", at: 0), Self.record("b1", sender: "B", at: 1)]
        let baseline: [String: Int64] = ["a1": 0, "b1": 0]

        XCTAssertTrue(MessageListSnapshotPrep.groupNeighbors(
            records: records, baseline: baseline, presentIn: [.message(localId: "a1"), .message(localId: "b1")]
        ).isEmpty)
    }

    // MARK: - Le choix touche tout le groupe, ids serveur compris

    func test_messageIdsInGroup_acknowledgedMessages_returnsEveryMemberByItsServerId() async throws {
        let store = try makeStore(with: [
            Self.record("l1", sender: "A", at: 0, serverId: "s1"),
            Self.record("l2", sender: "A", at: 1, serverId: "s2"),
            Self.record("l3", sender: "A", at: 2, serverId: "s3"),
        ])
        await store.refreshFromDB()
        let vc = makeVC(store: store)

        XCTAssertEqual(vc.rowGroups.messageIds(inGroupEndingAt: "s2"), ["s2", "s1"],
                       "la rangée connaît son id serveur : le groupe se retrouve par lui")
    }

    // MARK: - Fabriques

    private func makeStore(with records: [MessageRecord]) throws -> MessageStore {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        try pool.write { db in for record in records { try record.insert(db) } }
        return MessageStore(conversationId: "c1", persistence: MessagePersistenceActor(dbWriter: pool))
    }

    private func makeVC(store: MessageStore) -> MessageListViewController {
        MessageListViewController(
            store: store,
            currentUserId: "user_me",
            accentColor: "#6366F1",
            isDirect: false,
            isDark: false,
            router: Router(),
            storyViewModel: StoryViewModel(),
            statusViewModel: StatusViewModel(),
            conversationListViewModel: ConversationListViewModel()
        )
    }

    private static func record(
        _ localId: String,
        sender: String,
        at seconds: TimeInterval,
        serverId: String? = nil,
        deleted: Bool = false
    ) -> MessageRecord {
        let createdAt = base.addingTimeInterval(seconds)
        return MessageRecord(
            localId: localId, serverId: serverId, conversationId: "c1", senderId: sender,
            content: "message \(localId)", originalLanguage: "fr", messageType: "text", messageSource: "user",
            contentType: "text", state: .sent, retryCount: 0, lastError: nil, isEncrypted: false,
            encryptionMode: nil, encryptedPayload: nil, replyToId: nil, storyReplyToId: nil, forwardedFromId: nil,
            forwardedFromConversationId: nil, replyToJson: nil, forwardedFromJson: nil, expiresAt: nil,
            effectFlags: 0, maxViewOnceCount: nil, viewOnceCount: 0, isEdited: false, editedAt: nil,
            deletedAt: deleted ? createdAt : nil, pinnedAt: nil, pinnedBy: nil, senderName: nil,
            senderUsername: nil, senderColor: nil, senderAvatarURL: nil, deliveredCount: 0, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil, createdAt: createdAt, sentAt: nil, deliveredAt: nil,
            readAt: nil, updatedAt: createdAt, attachmentsJson: nil, reactionsJson: nil, reactionCount: 0,
            currentUserReactionsJson: nil, mentionedUsersJson: nil, cachedBubbleWidth: nil,
            cachedBubbleHeight: nil, cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil, layoutVersion: 0, layoutMaxWidth: nil, changeVersion: 0
        )
    }
}
