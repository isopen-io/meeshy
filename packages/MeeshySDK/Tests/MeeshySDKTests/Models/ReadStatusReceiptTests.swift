import XCTest
@testable import MeeshySDK

/// #7433 — la règle unique des deux réducteurs iOS de `read-status:updated`,
/// et la guérison par le REST des coches déjà fausses.
final class ReadStatusReceiptTests: XCTestCase {

    // MARK: - describedMessageId

    func test_describedMessageId_namedSummary_winsOverTheLatestMessage() {
        let summary = ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 1, messageId: "named")
        XCTAssertEqual(ReadStatusReceipt.describedMessageId(of: summary, latestMessageId: "latest"), "named")
    }

    func test_describedMessageId_unnamedSummary_describesTheLatestMessage() {
        let summary = ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 0)
        XCTAssertEqual(ReadStatusReceipt.describedMessageId(of: summary, latestMessageId: "latest"), "latest")
    }

    func test_describedMessageId_zeroDenominator_describesNothing() {
        let summary = ReadStatusSummary(totalMembers: 0, deliveredCount: 0, readCount: 0, messageId: "named")
        XCTAssertNil(ReadStatusReceipt.describedMessageId(of: summary, latestMessageId: "latest"))
    }

    // MARK: - merged

    func test_merged_olderSummary_neverLowersCounters() {
        let current = ReadStatusReceipt.Counters(deliveredCount: 2, readCount: 2, recipientCount: 2, readByAllAt: nil)
        let next = ReadStatusReceipt.merged(current, with: ReadStatusSummary(totalMembers: 2, deliveredCount: 1, readCount: 0))
        XCTAssertEqual(next.deliveredCount, 2)
        XCTAssertEqual(next.readCount, 2)
    }

    func test_merged_adoptsTheServedDenominator() {
        let current = ReadStatusReceipt.Counters(deliveredCount: 0, readCount: 0, recipientCount: 0, readByAllAt: nil)
        let next = ReadStatusReceipt.merged(current, with: ReadStatusSummary(totalMembers: 4, deliveredCount: 1, readCount: 1))
        XCTAssertEqual(next.recipientCount, 4)
    }

    func test_merged_keepsAKnownReadByAllAt() {
        let known = Date(timeIntervalSince1970: 1_000)
        let current = ReadStatusReceipt.Counters(deliveredCount: 1, readCount: 1, recipientCount: 1, readByAllAt: known)
        let next = ReadStatusReceipt.merged(
            current,
            with: ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 1, readByAllAt: Date(timeIntervalSince1970: 2_000))
        )
        XCTAssertEqual(next.readByAllAt, known)
    }

    // MARK: - adoptServedReceipts (REST)

    private func corruptedReadRecord() -> MessageRecord {
        var record = MessageRecordFactory.make(senderId: "user_me", state: .read)
        record.serverId = "srv"
        record.readByAllAt = Date(timeIntervalSince1970: 1_000)
        record.deliveredToAllAt = Date(timeIntervalSince1970: 900)
        return record
    }

    /// La guérison : une bulle gravée « Lu » par l'ancien chemin temps réel
    /// retombe sur ce que le serveur sert — ce que la fiche « Vu par » affiche.
    func test_adoptServedReceipts_servedDenominator_undoesAFalseRead() {
        var record = corruptedReadRecord()
        record.adoptServedReceipts(
            deliveredCount: 1, readCount: 0, recipientCount: 1,
            deliveredToAllAt: nil, readByAllAt: nil, computedState: .delivered
        )
        XCTAssertNil(record.readByAllAt)
        XCTAssertEqual(record.state, .delivered)
        XCTAssertEqual(record.toMessage(currentUserId: "user_me").deliveryStatus, .delivered)
    }

    func test_adoptServedReceipts_servedDenominator_keepsARealRead() {
        var record = corruptedReadRecord()
        record.adoptServedReceipts(
            deliveredCount: 1, readCount: 1, recipientCount: 1,
            deliveredToAllAt: nil, readByAllAt: nil, computedState: .delivered
        )
        XCTAssertEqual(record.toMessage(currentUserId: "user_me").deliveryStatus, .read)
    }

    /// Sans dénominateur, la passerelle n'a rien calculé : rien de confirmé
    /// n'est effacé.
    func test_adoptServedReceipts_withoutDenominator_keepsConfirmedMarkers() {
        var record = corruptedReadRecord()
        record.adoptServedReceipts(
            deliveredCount: 0, readCount: 0, recipientCount: nil,
            deliveredToAllAt: nil, readByAllAt: nil, computedState: .sent
        )
        XCTAssertNotNil(record.readByAllAt)
        XCTAssertEqual(record.state, .read)
    }

    func test_adoptServedReceipts_inFlightRow_advancesToSent() {
        var record = MessageRecordFactory.make(senderId: "user_me", state: .sending)
        record.adoptServedReceipts(
            deliveredCount: 0, readCount: 0, recipientCount: 1,
            deliveredToAllAt: nil, readByAllAt: nil, computedState: .sent
        )
        XCTAssertEqual(record.state, .sent)
    }

    // MARK: - ConversationSyncEngine.applyReadReceipt (cache)

    private func own(_ id: String, at seconds: TimeInterval, status: MeeshyMessage.DeliveryStatus = .sent) -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: "c", senderId: "user_me", content: id,
                      createdAt: Date(timeIntervalSince1970: seconds), deliveryStatus: status, isMe: true)
    }

    private func theirs(_ id: String, at seconds: TimeInterval) -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: "c", senderId: "user_peer", content: id,
                      createdAt: Date(timeIntervalSince1970: seconds), deliveryStatus: .sent, isMe: false)
    }

    func test_cacheApplyReadReceipt_namedSummary_movesOnlyTheNamedBubble() {
        let messages = [own("m1", at: 1), own("m2", at: 2), own("m3", at: 3)]
        let updated = ConversationSyncEngine.applyReadReceipt(
            to: messages,
            summary: ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 1, messageId: "m1")
        )
        XCTAssertEqual(updated.map(\.deliveryStatus), [.read, .sent, .sent])
    }

    func test_cacheApplyReadReceipt_latestIsThePeers_leavesMineUntouched() {
        let messages = [own("mine", at: 1), theirs("theirs", at: 2)]
        let updated = ConversationSyncEngine.applyReadReceipt(
            to: messages,
            summary: ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 1)
        )
        XCTAssertEqual(updated[0].deliveryStatus, .sent)
        XCTAssertEqual(updated[0].readCount, 0)
    }

    func test_cacheApplyReadReceipt_partialGroupRead_staysDelivered() {
        let updated = ConversationSyncEngine.applyReadReceipt(
            to: [own("g", at: 1)],
            summary: ReadStatusSummary(totalMembers: 3, deliveredCount: 3, readCount: 1, messageId: "g")
        )
        XCTAssertEqual(updated[0].deliveryStatus, .delivered)
        XCTAssertEqual(updated[0].recipientCount, 3)
    }

    func test_cacheApplyReadReceipt_neverDowngradesARead() {
        let updated = ConversationSyncEngine.applyReadReceipt(
            to: [own("m", at: 1, status: .read)],
            summary: ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 0, messageId: "m")
        )
        XCTAssertEqual(updated[0].deliveryStatus, .read)
    }

    // MARK: - leavesOlderBehind (#26651)

    private func summary(delivered: Int, read: Int, of messageId: String?, members: Int = 3) -> ReadStatusSummary {
        ReadStatusSummary(totalMembers: members, deliveredCount: delivered, readCount: read, messageId: messageId)
    }

    private func at(_ seconds: TimeInterval) -> Date { Date(timeIntervalSince1970: seconds) }

    private func counted(_ message: MeeshyMessage, delivered: Int, read: Int) -> MeeshyMessage {
        var next = message
        next.deliveredCount = delivered
        next.readCount = read
        return next
    }

    /// Le pair ouvre le fil sans dire ce qu'il a lu : un seul résumé part, celui du dernier message.
    func test_leavesOlderBehind_oneSummaryForAWholeReading_isAGap() {
        let messages = [own("m1", at: 1), counted(own("m2", at: 2), delivered: 1, read: 1)]

        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(summary(delivered: 1, read: 1, of: "m2", members: 1), in: messages))
        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(summary(delivered: 1, read: 1, of: nil, members: 1), in: messages))
    }

    /// Un lot déclaré, du plus ancien au plus récent : chaque message arrive avec son accusé, rien ne manque.
    func test_leavesOlderBehind_everyMessageAnnounced_isNoGap() {
        let start = [own("m1", at: 1), own("m2", at: 2), own("m3", at: 3)]

        let gaps = ["m1", "m2", "m3"].reduce(into: (messages: start, found: [Bool]())) { state, id in
            let next = summary(delivered: 1, read: 1, of: id, members: 1)
            state.messages = ReadStatusReceipt.applied(next, to: state.messages)
            state.found.append(ReadStatusReceipt.leavesOlderBehind(next, in: state.messages))
        }.found

        XCTAssertEqual(gaps, [false, false, false])
    }

    /// Le dernier message est celui d'un pair : ma propre lecture y compte, pas dans les miens.
    func test_leavesOlderBehind_peersMessage_admitsMyOwnReading() {
        let messages = [own("mine", at: 1), theirs("theirs", at: 2)]

        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(summary(delivered: 1, read: 1, of: "theirs"), in: messages))
        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(summary(delivered: 2, read: 2, of: "theirs"), in: messages))
        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(summary(delivered: 2, read: 0, of: "theirs"), in: messages))
    }

    /// Dans un groupe, le résumé d'un message du pair ne dit pas QUI l'a lu : une seule lecture peut être la mienne. Celui
    /// qui vient d'acquitter, lui, a lu ou reçu les miens.
    func test_leavesOlderBehind_theOneWhoAcknowledges_countsOnMyOlderMessages() {
        let one = summary(delivered: 1, read: 1, of: "theirs")
        let unread = [own("mine", at: 1), theirs("theirs", at: 2)]
        let delivered = [counted(own("mine", at: 1), delivered: 1, read: 0), theirs("theirs", at: 2)]
        let read = [counted(own("mine", at: 1), delivered: 1, read: 1), theirs("theirs", at: 2)]

        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(one, by: nil, in: unread), "ma propre lecture ne dit rien des miens")
        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(one, by: .received, in: unread))
        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(one, by: .received, peerCountedUpTo: at(1), in: delivered))
        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(one, by: .read, in: delivered))
        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(one, by: .read, peerCountedUpTo: at(1), in: read))
    }

    /// `m4` lu par B seul, `m5` lu par C seul : les comptes sont égaux, et C a pourtant lu `m4`. Seul son propre accusé, ou un
    /// message qui compte tout le monde, dit que rien ne manque.
    func test_leavesOlderBehind_equalCountsInAGroup_areAGapUntilThisPeerIsCounted() {
        let one = summary(delivered: 2, read: 1, of: "m5", members: 2)
        let byAnother = [counted(own("m4", at: 4), delivered: 2, read: 1), counted(own("m5", at: 5), delivered: 2, read: 1)]
        let byAll = [counted(own("m4", at: 4), delivered: 2, read: 2), counted(own("m5", at: 5), delivered: 2, read: 1)]

        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(one, by: .read, in: byAnother))
        XCTAssertTrue(ReadStatusReceipt.leavesOlderBehind(one, by: .read, peerCountedUpTo: at(3), in: byAnother))
        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(one, by: .read, peerCountedUpTo: at(4), in: byAnother))
        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(one, by: .read, in: byAll))
        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(one, by: .received, in: byAnother), "remis à tous, `m4` ne perd aucune remise")
    }

    func test_leavesOlderBehind_nothingToCompare_isNoGap() {
        let sending = own("sending", at: 1, status: .sending)
        let read = summary(delivered: 1, read: 1, of: "m2", members: 1)

        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(read, in: []))
        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(read, in: [sending, own("m2", at: 2)]))
        XCTAssertFalse(ReadStatusReceipt.leavesOlderBehind(read, in: [theirs("t", at: 1), own("m2", at: 2), own("m3", at: 3)]))
        XCTAssertFalse(
            ReadStatusReceipt.leavesOlderBehind(summary(delivered: 0, read: 0, of: "m2", members: 0), in: [own("m1", at: 1)]),
            "un dénominateur nul est le chemin d'erreur de la passerelle"
        )
    }

    // MARK: - keepingReceipts (#26651)

    func test_keepingReceipts_servedPageSaysNothingOfThem_keepsTheHeldOnes() {
        let lastReader = Date(timeIntervalSince1970: 9)
        var held = counted(own("m", at: 1, status: .read), delivered: 2, read: 2)
        held.recipientCount = 2
        held.readByAllAt = lastReader
        var served = counted(own("m", at: 1, status: .delivered), delivered: 1, read: 0)
        served.content = "corrigé"

        let kept = served.keepingReceipts(of: held)

        XCTAssertEqual(kept.content, "corrigé", "seuls les accusés viennent de l'appareil")
        XCTAssertEqual(kept.deliveryStatus, .read)
        XCTAssertEqual([kept.deliveredCount, kept.readCount, kept.recipientCount], [2, 2, 2])
        XCTAssertEqual(kept.readByAllAt, lastReader)
    }

    /// La page prouve que l'envoi est arrivé : la copie locale encore en vol n'a aucun accusé à garder.
    func test_keepingReceipts_heldStillInFlight_takesTheServedOnes() {
        let served = counted(own("m", at: 1, status: .delivered), delivered: 1, read: 0)

        XCTAssertEqual(served.keepingReceipts(of: own("m", at: 1, status: .sending)).deliveryStatus, .delivered)
    }
}
