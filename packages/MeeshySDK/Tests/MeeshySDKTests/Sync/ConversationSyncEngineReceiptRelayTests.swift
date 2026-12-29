import Combine
import GRDB
import XCTest
@testable import MeeshySDK

/// #26651 — un accusé reçu conversation FERMÉE atteint la table que le fil lit, et un accusé arrivé seul pour plusieurs
/// messages fait relire le fil en entier : sans quoi un 304 garderait des coches en retard.
final class ConversationSyncEngineReceiptRelayTests: XCTestCase {

    private let threadId = "c-closed"

    private struct SUT {
        let engine: ConversationSyncEngine
        let socket: MockMessageSocket
        let cache: CacheCoordinator
        let receipts: LiveReceiptsContinuity
        let relayed: RealtimeMutationCollector
    }

    private func makeSUT() async throws -> SUT {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let socket = MockMessageSocket()
        let cache = CacheCoordinator(messageSocket: socket, socialSocket: MockSocialSocket(), db: db)
        let receipts = LiveReceiptsContinuity()
        let engine = ConversationSyncEngine(
            cache: cache,
            conversationService: MockConversationService(),
            messageService: MockMessageService(),
            messageSocket: socket,
            socialSocket: MockSocialSocket(),
            api: MockAPIClient(),
            syncDelta: MockSyncDeltaMuet(),
            liveReceipts: receipts,
            currentUserId: { "u-me" }
        )
        let relayed = RealtimeMutationCollector()
        engine.realtimeMessagePersistor = { await relayed.append($0) }
        await engine.startSocketRelay()
        receipts.connected()
        receipts.readInFull(threadId, since: receipts.departure(of: threadId))
        return SUT(engine: engine, socket: socket, cache: cache, receipts: receipts, relayed: relayed)
    }

    private func waitUntil(timeout: TimeInterval = 2, _ condition: () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 15_000_000)
        }
        return await condition()
    }

    private func mine(
        _ id: String, at seconds: TimeInterval, delivered: Int = 0, read: Int = 0
    ) -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: threadId, senderId: "u-me", content: id,
                      createdAt: Date(timeIntervalSince1970: seconds), deliveryStatus: .sent, isMe: true,
                      deliveredCount: delivered, readCount: read)
    }

    private func read(
        _ messageId: String, by reader: String, members: Int = 1, readers: Int? = nil, type: String = "read"
    ) -> ReadStatusUpdateEvent {
        ReadStatusUpdateEvent(
            conversationId: threadId, participantId: "p-\(reader)", userId: reader, type: type, updatedAt: Date(),
            summary: ReadStatusSummary(
                totalMembers: members, deliveredCount: members, readCount: readers ?? members, messageId: messageId
            )
        )
    }

    func test_readStatusUpdated_conversationClosed_reachesTheCanonicalStore() async throws {
        let sut = try await makeSUT()
        let event = read("m1", by: "u-peer")

        sut.socket.readStatusUpdated.send(event)

        let received = await waitUntil {
            await sut.relayed.mutations.contains(
                .receiptsCounted(conversationId: threadId, summary: event.summary, authorId: "u-me")
            )
        }
        XCTAssertTrue(received, "l'accusé ne vit plus seulement dans le cache que le fil ne lit pas")
    }

    /// Ma lecture ne coche aucun de mes messages, et un dénominateur nul est le chemin d'erreur de la passerelle : ni l'un ni
    /// l'autre n'écrit. L'accusé du pair, parti le dernier, borne l'attente.
    func test_readStatusUpdated_sayingNothingOfMyMessages_writesNothing() async throws {
        let sut = try await makeSUT()

        sut.socket.readStatusUpdated.send(read("theirs", by: "u-me"))
        sut.socket.readStatusUpdated.send(read("m0", by: "u-peer", members: 0))
        sut.socket.readStatusUpdated.send(read("m1", by: "u-peer"))

        let settled = await waitUntil { await !sut.relayed.mutations.isEmpty }
        XCTAssertTrue(settled)
        let relayed = await sut.relayed.mutations
        XCTAssertEqual(relayed, [
            .receiptsCounted(conversationId: threadId, summary: read("m1", by: "u-peer").summary, authorId: "u-me")
        ])
    }

    /// Le pair a tout lu sans le déclarer : seul le dernier message est annoncé. Le fil se relit en entier.
    func test_readStatusUpdated_oneReceiptForSeveralMessages_makesTheNextReadStrict() async throws {
        let sut = try await makeSUT()
        try await sut.cache.messages.save([mine("m1", at: 1), mine("m2", at: 2)], for: threadId)

        sut.socket.readStatusUpdated.send(read("m2", by: "u-peer"))

        let relayed = await waitUntil { await !sut.relayed.mutations.isEmpty }
        XCTAssertTrue(relayed)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
    }

    func test_readStatusUpdated_oneReceiptPerMessage_keepsTheThreadRevalidable() async throws {
        let sut = try await makeSUT()
        try await sut.cache.messages.save([mine("m1", at: 1), mine("m2", at: 2)], for: threadId)

        sut.socket.readStatusUpdated.send(read("m1", by: "u-peer"))
        sut.socket.readStatusUpdated.send(read("m2", by: "u-peer"))

        let both = await waitUntil { await sut.relayed.mutations.count == 2 }
        XCTAssertTrue(both)
        XCTAssertTrue(sut.receipts.receiptsMovedSinceFullRead(of: threadId), "la prochaine ouverture annonce la capacité")
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: true)
    }

    /// La page est partie, l'accusé du pair arrive avant qu'elle se grave : elle ne vaut pas une lecture entière.
    func test_readStatusUpdated_whileAPageIsOnItsWay_makesTheNextReadStrict() async throws {
        let sut = try await makeSUT()
        let asked = sut.receipts.departure(of: threadId)

        sut.socket.readStatusUpdated.send(read("m1", by: "u-peer"))

        let received = await waitUntil { await !sut.relayed.mutations.isEmpty }
        XCTAssertTrue(received)
        sut.receipts.readInFull(threadId, since: asked)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
    }

    /// La passerelle rejoue mes réceptions à chaque entrée dans la salle : l'ouverture qui les provoque reste comptée. Un
    /// second événement, d'un pair d'un autre fil, borne l'attente.
    func test_readStatusUpdated_myOwnReplayedReception_leavesTheReadInFull() async throws {
        let sut = try await makeSUT()
        let asked = sut.receipts.departure(of: threadId)

        sut.socket.readStatusUpdated.send(read("theirs", by: "u-me", type: "received"))
        sut.socket.readStatusUpdated.send(ReadStatusUpdateEvent(
            conversationId: "c-other", participantId: "p", userId: "u-peer", type: "read", updatedAt: Date(),
            summary: ReadStatusSummary(totalMembers: 1, deliveredCount: 1, readCount: 1, messageId: "other")
        ))

        let settled = await waitUntil { await !sut.relayed.mutations.isEmpty }
        XCTAssertTrue(settled)
        sut.receipts.readInFull(threadId, since: asked)
        XCTAssertFalse(sut.receipts.receiptsMovedSinceFullRead(of: threadId))
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: true)
    }

    /// Le pair répond puis lit : le dernier message est le sien, que personne n'a lu. Les miens l'ont été.
    func test_readStatusUpdated_latestMessageIsThePeers_stillRereadsMine() async throws {
        let sut = try await makeSUT()
        let theirs = MeeshyMessage(id: "t1", conversationId: threadId, senderId: "u-peer", content: "t1",
                                   createdAt: Date(timeIntervalSince1970: 2), deliveryStatus: .sent, isMe: false)
        try await sut.cache.messages.save([mine("m1", at: 1), theirs], for: threadId)

        sut.socket.readStatusUpdated.send(ReadStatusUpdateEvent(
            conversationId: threadId, participantId: "p-u-peer", userId: "u-peer", type: "read", updatedAt: Date(),
            summary: ReadStatusSummary(totalMembers: 1, deliveredCount: 0, readCount: 0, messageId: "t1")
        ))

        let relayed = await waitUntil { await !sut.relayed.mutations.isEmpty }
        XCTAssertTrue(relayed)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
    }

    // MARK: - En groupe : un compte ne dit pas QUI a lu

    /// B a lu `m4`, puis C lit tout depuis sa liste : un seul résumé part, « `m5` lu par un ». `m4` est lu par les deux, et
    /// les comptes, égaux, ne le disent pas.
    func test_readStatusUpdated_groupReadingAnnouncedByItsLastMessage_makesTheNextReadStrict() async throws {
        let sut = try await makeSUT()
        try await sut.cache.messages.save(
            [mine("m4", at: 4, delivered: 2, read: 1), mine("m5", at: 5, delivered: 2)], for: threadId
        )

        sut.socket.readStatusUpdated.send(read("m5", by: "u-c", members: 2, readers: 1))

        let relayed = await waitUntil { await !sut.relayed.mutations.isEmpty }
        XCTAssertTrue(relayed)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
    }

    /// Chacun annonce chaque message : rien ne manque, et le fil garde ses 304 bien que `m4` n'ait pas encore été lu par tous
    /// quand B lit `m5`.
    func test_readStatusUpdated_groupReadingAnnouncedMessageByMessage_keepsTheThreadRevalidable() async throws {
        let sut = try await makeSUT()
        try await sut.cache.messages.save(
            [mine("m4", at: 4, delivered: 2), mine("m5", at: 5, delivered: 2)], for: threadId
        )

        sut.socket.readStatusUpdated.send(read("m4", by: "u-b", members: 2, readers: 1))
        sut.socket.readStatusUpdated.send(read("m5", by: "u-b", members: 2, readers: 1))
        sut.socket.readStatusUpdated.send(read("m4", by: "u-c", members: 2, readers: 2))
        sut.socket.readStatusUpdated.send(read("m5", by: "u-c", members: 2, readers: 2))

        let all = await waitUntil { await sut.relayed.mutations.count == 4 }
        XCTAssertTrue(all)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: true)
    }

    /// C ouvre le fil au milieu : la passerelle nomme le dernier message, où C n'est pas compté. Quand C lit enfin tout depuis
    /// sa liste, ce qu'il n'avait pas lu manque encore.
    func test_readStatusUpdated_partialReadingThenAllOfIt_makesTheNextReadStrictAgain() async throws {
        let sut = try await makeSUT()
        try await sut.cache.messages.save(
            [mine("m4", at: 4, delivered: 3, read: 2), mine("m5", at: 5, delivered: 3, read: 1)], for: threadId
        )
        sut.socket.readStatusUpdated.send(read("m5", by: "u-c", members: 3, readers: 1))
        let partial = await waitUntil { await sut.relayed.mutations.count == 1 }
        XCTAssertTrue(partial)
        sut.receipts.readInFull(threadId, since: sut.receipts.departure(of: threadId))

        sut.socket.readStatusUpdated.send(read("m5", by: "u-c", members: 3, readers: 2))

        let whole = await waitUntil { await sut.relayed.mutations.count == 2 }
        XCTAssertTrue(whole)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
    }

    /// Le dernier message est celui d'un pair, dont l'appareil ne pose pas les comptes : C, déjà compté jusque-là, ne coûte
    /// qu'une relecture.
    func test_readStatusUpdated_peerAlreadyCounted_costsOneFullReadOnly() async throws {
        let sut = try await makeSUT()
        let theirs = { (id: String, seconds: TimeInterval) in
            MeeshyMessage(id: id, conversationId: self.threadId, senderId: "u-b", content: id,
                          createdAt: Date(timeIntervalSince1970: seconds), deliveryStatus: .sent, isMe: false)
        }
        try await sut.cache.messages.save(
            [mine("m4", at: 4, delivered: 3, read: 1), theirs("t5", 5), theirs("t6", 6)], for: threadId
        )
        sut.socket.readStatusUpdated.send(read("t5", by: "u-c", members: 3, readers: 1))
        let first = await waitUntil { await sut.relayed.mutations.count == 1 }
        XCTAssertTrue(first)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
        sut.receipts.readInFull(threadId, since: sut.receipts.departure(of: threadId))

        sut.socket.readStatusUpdated.send(read("t6", by: "u-c", members: 3, readers: 1))

        let second = await waitUntil { await sut.relayed.mutations.count == 2 }
        XCTAssertTrue(second)
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: true)
    }

    /// Le dernier message est de B et JE l'ai lu : l'appareil n'en pose pas le compte. C ouvre le fil au milieu, et la passerelle
    /// nomme `t5` où seul moi suis compté ; quand C lit enfin tout, `m4` manque encore. Un accusé d'un autre message, glissé
    /// entre les deux, n'y change rien.
    func test_readStatusUpdated_partialReadingOfAMessageIRead_makesTheNextReadStrictAgain() async throws {
        for interleaved in [nil, "t3"] {
            let sut = try await makeSUT()
            let theirs = { (id: String, seconds: TimeInterval) in
                MeeshyMessage(id: id, conversationId: self.threadId, senderId: "u-b", content: id,
                              createdAt: Date(timeIntervalSince1970: seconds), deliveryStatus: .sent, isMe: false)
            }
            try await sut.cache.messages.save(
                [theirs("t3", 3), mine("m4", at: 4, delivered: 2, read: 1), theirs("t5", 5)], for: threadId
            )
            sut.socket.readStatusUpdated.send(read("t5", by: "u-me", members: 2, readers: 1))
            if let interleaved {
                sut.socket.readStatusUpdated.send(read(interleaved, by: "u-me", members: 2, readers: 1))
            }
            sut.socket.readStatusUpdated.send(read("t5", by: "u-c", members: 2, readers: 1))
            let partial = await waitUntil { await sut.relayed.mutations.count == 1 }
            XCTAssertTrue(partial)
            sut.receipts.readInFull(threadId, since: sut.receipts.departure(of: threadId))

            sut.socket.readStatusUpdated.send(read("t5", by: "u-c", members: 2, readers: 2))

            let whole = await waitUntil { await sut.relayed.mutations.count == 2 }
            XCTAssertTrue(whole)
            await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
        }
    }

    // MARK: - Les compteurs changent sans accusé

    /// Taire puis rendre mes accusés, ici ou sur un autre appareil : la passerelle recompte, et un 304 ne le dirait pas.
    func test_userPreferencesUpdated_privacy_makesTheNextReadStrict() async throws {
        let sut = try await makeSUT()

        sut.socket.userPreferencesUpdated.send(UserPreferencesUpdatedEvent(userId: "u-me", category: "privacy"))

        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
        sut.receipts.readInFull(threadId, since: sut.receipts.departure(of: threadId))
        await assertNextRead(of: threadId, in: sut.receipts, isConditional: true)
    }

    func test_userPreferencesUpdated_anotherCategory_keepsTheThreadRevalidable() async throws {
        let sut = try await makeSUT()

        sut.socket.userPreferencesUpdated.send(UserPreferencesUpdatedEvent(userId: "u-me", category: "audio"))

        await assertNextRead(of: threadId, in: sut.receipts, isConditional: true)
    }

    /// Celui qui n'avait pas lu s'en va : mon message est désormais lu par tous.
    func test_participantLeft_rereadsThatThreadOnly() async throws {
        let sut = try await makeSUT()
        sut.receipts.readInFull("c-other", since: sut.receipts.departure(of: "c-other"))

        sut.socket.participantSelfLeft.send(try JSONDecoder().decode(
            ParticipantLeftEvent.self, from: Data(#"{"conversationId":"c-closed","userId":"u-d","displayName":"Dana","leftAt":"2026-12-28T10:00:00.000Z"}"#.utf8)
        ))

        await assertNextRead(of: threadId, in: sut.receipts, isConditional: false)
        await assertNextRead(of: "c-other", in: sut.receipts, isConditional: true)
    }
}
