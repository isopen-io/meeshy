import XCTest
@testable import Meeshy
import MeeshySDK

@MainActor
final class ConversationReadReceiptSenderTests: XCTestCase {

    private struct Enqueued: Equatable {
        let conversationId: String
        let messageIds: [String]?
        let caughtUpId: String?
        let language: String?
        let exceptions: [String: String]?
    }

    private final class OutboxSpy {
        var calls: [Enqueued] = []
    }

    private func makeSUT(
        confirmed: ConfirmedReadReceipts? = nil, readLedger: ConversationReadLedger = ConversationReadLedger()
    ) throws -> (sut: ConversationReadReceiptSender, engine: MockConversationSyncEngine, outbox: OutboxSpy) {
        let engine = MockConversationSyncEngine()
        let outbox = OutboxSpy()
        let receipts = try confirmed ?? makeConfirmed()
        let sut = ConversationReadReceiptSender(
            syncEngine: engine, confirmed: receipts, readLedger: readLedger
        ) { conversationId, messageIds, caughtUpId, languages in
            outbox.calls.append(Enqueued(
                conversationId: conversationId, messageIds: messageIds, caughtUpId: caughtUpId,
                language: languages?.language, exceptions: languages?.exceptions
            ))
        }
        return (sut, engine, outbox)
    }

    private func makeConfirmed() throws -> ConfirmedReadReceipts {
        let suite = "meeshy.tests.confirmed-receipts.\(UUID().uuidString)"
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: suite) }
        return ConfirmedReadReceipts(defaults: try XCTUnwrap(UserDefaults(suiteName: suite)), account: { "alice" })
    }

    private func waitUntil(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<200 where !condition() { try? await Task.sleep(nanoseconds: 10_000_000) }
    }

    func test_send_withCaughtUpId_marksReadLocallyThenEnqueues() async throws {
        let (sut, engine, outbox) = try makeSUT()

        sut.send(conversationId: "conv-1", messageIds: ["m1"], caughtUpId: "m1", languages: nil)

        await waitUntil { engine.markConversationReadLocallyCallCount == 1 }
        XCTAssertEqual(engine.lastMarkReadConversationId, "conv-1")
        XCTAssertEqual(outbox.calls.map(\.caughtUpId), ["m1"])
    }

    func test_send_withNilMessageIds_marksReadLocally() async throws {
        let (sut, engine, outbox) = try makeSUT()

        sut.send(conversationId: "conv-1", messageIds: nil, caughtUpId: nil, languages: nil)

        await waitUntil { engine.markConversationReadLocallyCallCount == 1 }
        XCTAssertEqual(engine.markConversationReadLocallyCallCount, 1)
        XCTAssertEqual(outbox.calls.count, 1)
    }

    func test_send_partialBatchWithoutCaughtUp_enqueuesOnly_andNeverMarksReadLocally() async throws {
        let (sut, engine, outbox) = try makeSUT()

        sut.send(conversationId: "conv-1", messageIds: ["m1", "m2"], caughtUpId: nil, languages: nil)
        try? await Task.sleep(nanoseconds: 50_000_000)

        XCTAssertEqual(engine.markConversationReadLocallyCallCount, 0)
        XCTAssertEqual(outbox.calls.map(\.messageIds), [["m1", "m2"]])
    }

    func test_send_forwardsLanguagesUnchanged() throws {
        let (sut, _, outbox) = try makeSUT()

        sut.send(conversationId: "conv-1", messageIds: ["m1"], caughtUpId: nil, languages: (language: "fr", exceptions: ["m1": "en"]))

        XCTAssertEqual(outbox.calls.first?.language, "fr")
        XCTAssertEqual(outbox.calls.first?.exceptions, ["m1": "en"])
    }

    // MARK: - Rouvrir un fil (#26650)

    /// Un fil lu jusqu'à `m3`, dont la passerelle a accepté l'accusé.
    private func makeReadThread() throws -> (
        sut: ConversationReadReceiptSender, engine: MockConversationSyncEngine, outbox: OutboxSpy, readLedger: ConversationReadLedger
    ) {
        let confirmed = try makeConfirmed()
        let readLedger = ConversationReadLedger()
        readLedger.apply(.serverUnread(conversationId: "conv-1", unreadCount: 0))
        confirmed.confirm(
            ReadReceiptContent(messageIds: ["m1", "m2", "m3"], caughtUpId: "m3", languages: (language: "fr", exceptions: [:])),
            in: "conv-1"
        )
        let (sut, engine, outbox) = try makeSUT(confirmed: confirmed, readLedger: readLedger)
        return (sut, engine, outbox, readLedger)
    }

    private func reopen(
        _ sut: ConversationReadReceiptSender, unread: Int = 0, showing messageIds: [String] = ["m2", "m3"],
        newest: String? = "m3", in language: String = "fr"
    ) {
        sut.noteOpening(conversationId: "conv-1", unreadCount: unread)
        sut.send(
            conversationId: "conv-1", messageIds: messageIds, caughtUpId: newest,
            languages: (language: language, exceptions: [:])
        )
    }

    func test_send_threadAlreadyReadToItsLastMessage_enqueuesNothing_andStillMarksReadLocally() async throws {
        let (sut, engine, outbox, _) = try makeReadThread()

        reopen(sut)

        XCTAssertEqual(outbox.calls, [])
        await waitUntil { engine.markConversationReadLocallyCallCount == 1 }
        XCTAssertEqual(engine.markConversationReadLocallyCallCount, 1)
    }

    func test_send_olderMessagesAlreadyReported_enqueuesNothing() throws {
        let (sut, _, outbox, _) = try makeReadThread()

        reopen(sut, showing: ["m1"], newest: nil)

        XCTAssertEqual(outbox.calls, [])
    }

    /// Le Résumé et la Rivière ne nomment aucun message, seulement la frontière.
    func test_send_frontierAloneAlreadyConfirmed_enqueuesNothing() throws {
        let (sut, _, outbox, _) = try makeReadThread()

        sut.send(conversationId: "conv-1", messageIds: nil, caughtUpId: "m3", languages: nil)

        XCTAssertEqual(outbox.calls, [])
    }

    func test_send_conversationServedWithUnread_enqueuesOnce() throws {
        let (sut, _, outbox, readLedger) = try makeReadThread()
        readLedger.apply(.serverUnread(conversationId: "conv-1", unreadCount: 1))

        reopen(sut)

        XCTAssertEqual(outbox.calls.map(\.caughtUpId), ["m3"])
    }

    func test_send_newMessage_enqueuesOnce() throws {
        let (sut, _, outbox, _) = try makeReadThread()

        reopen(sut, showing: ["m3", "m4"], newest: "m4")

        XCTAssertEqual(outbox.calls.map(\.caughtUpId), ["m4"])
    }

    /// « Marquer non lu » ne touche que la ligne : le registre des comptes servis dit encore 0.
    func test_send_threadMarkedUnreadOnThisDevice_enqueuesOnce() throws {
        let (sut, _, outbox, _) = try makeReadThread()

        reopen(sut, unread: 1)

        XCTAssertEqual(outbox.calls.map(\.caughtUpId), ["m3"])
    }

    /// La ligne qu'un lien tire du cache dit encore 0, le registre a déjà reçu le « non lu » d'un autre appareil. Ouvrir
    /// remet le registre à zéro avant que le premier message ne soit vu.
    func test_noteOpening_ledgerAheadOfTheRow_enqueuesOnce() throws {
        let (sut, _, outbox, readLedger) = try makeReadThread()
        readLedger.apply(.serverUnread(conversationId: "conv-1", unreadCount: 1))

        sut.noteOpening(conversationId: "conv-1", unreadCount: 0)
        readLedger.apply(.localMarkRead(conversationId: "conv-1"))
        sut.send(
            conversationId: "conv-1", messageIds: ["m2", "m3"], caughtUpId: "m3",
            languages: (language: "fr", exceptions: [:])
        )

        XCTAssertEqual(outbox.calls.map(\.caughtUpId), ["m3"])
    }

    /// Un message survolé à la visite d'avant n'a jamais été déclaré lu : son expéditeur attend encore l'accusé.
    func test_send_messageNeverReported_enqueuesOnce() throws {
        let (sut, _, outbox, _) = try makeReadThread()

        reopen(sut, showing: ["m0", "m3"])

        XCTAssertEqual(outbox.calls.map(\.messageIds), [["m0", "m3"]])
    }

    func test_send_messagesReadInAnotherLanguage_enqueuesOnce() throws {
        let (sut, _, outbox, _) = try makeReadThread()

        reopen(sut, in: "en")

        XCTAssertEqual(outbox.calls.map(\.language), ["en"])
    }

    /// Rien de confirmé (accusé encore en file, échoué, ou jamais accepté par cette passerelle) : il part, comme avant.
    func test_send_receiptNeverConfirmed_enqueuesAtEachOpening() throws {
        let readLedger = ConversationReadLedger()
        readLedger.apply(.serverUnread(conversationId: "conv-1", unreadCount: 0))
        let (sut, _, outbox) = try makeSUT(readLedger: readLedger)

        reopen(sut)
        reopen(sut)

        XCTAssertEqual(outbox.calls.count, 2)
    }

    func test_send_unreadCountUnknown_enqueuesOnce() throws {
        let (sut, _, outbox, readLedger) = try makeReadThread()
        readLedger.reset()

        reopen(sut)

        XCTAssertEqual(outbox.calls.count, 1)
    }

    /// Le premier acte d'un regard dit « tout ce qui précède » : aucun accusé d'avant ne le couvre.
    func test_send_everythingBefore_enqueuesOnce_evenOnAReadThread() throws {
        let (sut, _, outbox, _) = try makeReadThread()

        sut.send(conversationId: "conv-1", messageIds: nil, caughtUpId: nil, languages: nil)

        XCTAssertEqual(outbox.calls.count, 1)
    }
}
