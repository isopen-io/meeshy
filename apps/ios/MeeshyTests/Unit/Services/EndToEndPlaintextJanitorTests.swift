import XCTest
import GRDB
import MeeshyE2EE
import MeeshySDK
import os
@testable import Meeshy

/// Un message effacé dans la base des messages vide le coffre E2EE (#13001) :
/// une suppression lancée ici seulement une fois confirmée, et seulement pour
/// le compte de cette base.
@MainActor
final class EndToEndPlaintextJanitorTests: XCTestCase {
    private let conversationId = "00000000000000000000ab01"
    private let me = "00000000000000000000aa11"

    private func persistence(with rows: [(local: String, server: String)]) async throws -> MessagePersistenceActor {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        let records = rows.map { row -> MessageRecord in
            var record = OptimisticTextRecordBuilder.record(
                localId: row.local, conversationId: conversationId, senderId: "00000000000000000000bb22", sender: nil,
                text: "", originalLanguage: "fr", messageType: "text", replyToId: nil, storyReplyToId: nil,
                forwardedFromId: nil, forwardedFromConversationId: nil, replyToJson: nil, effectFlags: 0,
                maxViewOnceCount: nil, locationJson: nil, stickerJson: nil, sealedEndToEnd: true,
                now: Date(), ephemeralDuration: nil
            )
            record.serverId = row.server
            return record
        }
        try await queue.write { db in try records.forEach { try $0.insert(db) } }
        return MessagePersistenceActor(dbWriter: queue, currentUserId: me)
    }

    private func content(_ attachments: [E2EEAttachmentPointer]? = nil) -> E2EEContent {
        E2EEContent(text: "à effacer", language: "fr", replyTo: nil, conversationId: conversationId, clientMessageId: "cid_1", sentAt: Date(),
                    attachments: attachments)
    }

    private let piece = EndToEndPlaintextJanitorTests.piece(2)

    private static func piece(_ seed: UInt8) -> E2EEAttachmentPointer {
        E2EEAttachmentPointer(
            id: String(format: "6add00000000000000000a%02x", seed), key: Data(repeating: 1, count: 64), digest: Data(repeating: seed, count: 32),
            size: 10, contentType: "image/jpeg", fileName: "a.jpg", kind: .image
        )
    }

    private func janitor(
        _ endToEnd: MockEndToEndMessaging, _ queue: MessagePersistenceActor,
        media: any EndToEndAttachmentMaterializing = RecordingMaterializer()
    ) -> EndToEndPlaintextJanitor {
        EndToEndPlaintextJanitor(endToEnd: endToEnd, media: media, queue: { await queue.plaintextErasures })
    }

    // MARK: - Un message supprimé ne laisse aucun fichier

    func test_anErasedMessage_leavesNoFile_andTheOthersKeepTheirs() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("e2ee-janitor-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let paths = EndToEndMediaPaths(directory: folder)
        let mine = Self.piece(2), other = Self.piece(3)
        for pointer in [mine, other] { try Data("image".utf8).write(to: paths.file(for: pointer)) }
        let queue = try await persistence(with: [("srv_1", "srv_1"), ("srv_2", "srv_2")])
        let endToEnd = MockEndToEndMessaging()
        await endToEnd.remember(content([mine]), from: me, as: ["srv_1"])
        await endToEnd.remember(content([other]), from: me, as: ["srv_2"])
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)

        await janitor(endToEnd, queue, media: EndToEndAttachmentVault(paths: paths, fetcher: InMemoryBlobGateway())).drain()

        let left = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        XCTAssertEqual(left, [paths.file(for: other).lastPathComponent])
        XCTAssertEqual(endToEnd.storedIds, ["srv_2"])
    }

    func test_aDeletionNotYetAccepted_keepsItsFiles() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1"), ("srv_2", "srv_2")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1", "srv_2"])
        await janitor(endToEnd, queue, media: media).drain()
        XCTAssertEqual(media.discarded.count, 0, "rien n'est effacé tant que rien n'est supprimé")

        try await queue.markDeletedAwaitingConfirmation(localId: "srv_1", deletedAt: Date())
        await janitor(endToEnd, queue, media: media).drain()
        XCTAssertEqual(media.discarded.count, 0, "une suppression pas encore acceptée peut se rétablir")

        try await queue.confirmDeletion(localId: "srv_1")
        await janitor(endToEnd, queue, media: media).drain()

        XCTAssertEqual(media.discarded.map { $0.map(\.id) }, [[piece.id]])
        XCTAssertEqual(endToEnd.storedIds, ["srv_2"])
    }

    func test_anEnvelopeOpenedAfterTheErasure_leavesNoFileEither() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)
        await janitor(endToEnd, queue, media: media).drain()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1"])

        await janitor(endToEnd, queue, media: media).reconsider("srv_1")

        XCTAssertEqual(media.discarded.map { $0.map(\.id) }, [[piece.id]])
    }

    /// Le texte seul désigne les fichiers : parti le premier, un arrêt entre les
    /// deux laisserait des fichiers que plus rien ne désigne.
    func test_theFilesLeaveBeforeTheText() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1"])
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)
        let textsWhenFilesLeave = OSAllocatedUnfairLock(initialState: [[String]]())
        media.onDiscard = { textsWhenFilesLeave.withLock { $0.append(endToEnd.storedIds) } }

        await janitor(endToEnd, queue, media: media).drain()

        XCTAssertEqual(textsWhenFilesLeave.withLock { $0 }, [["srv_1"]])
        XCTAssertEqual(endToEnd.storedIds, [])
    }

    func test_aFileThatStays_holdsOnlyItsOwnMessage_untilTheNextPass() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1"), ("srv_2", "srv_2")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1"])
        await endToEnd.remember(content([Self.piece(3)]), from: me, as: ["srv_2"])
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)
        try await queue.markDeleted(localId: "srv_2", deletedAt: Date(), origin: .authenticated)
        media.stuckPieces = [piece.id]

        await janitor(endToEnd, queue, media: media).drain()
        XCTAssertEqual(endToEnd.storedIds, ["srv_1"])
        let held = try await queue.plaintextErasures.pending(limit: 10)
        XCTAssertEqual(held, ["srv_1"])

        media.stuckPieces = []
        await janitor(endToEnd, queue, media: media).drain()
        XCTAssertEqual(endToEnd.storedIds, [])
    }

    /// L'enveloppe ouverte après l'effacement, un échec, puis l'app s'arrête :
    /// l'effacement est dans la file, la passe suivante l'achève.
    func test_aLateEnvelopeWhoseErasureFails_isErasedByTheNextPass() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)
        await janitor(endToEnd, queue, media: media).drain()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1"])
        endToEnd.piecesFailure = CocoaError(.fileReadUnknown)
        await janitor(endToEnd, queue, media: media).reconsider("srv_1")
        XCTAssertEqual(endToEnd.storedIds, ["srv_1"])

        endToEnd.piecesFailure = nil
        await janitor(endToEnd, queue, media: media).drain()

        XCTAssertEqual(media.discarded.map { $0.map(\.id) }, [[piece.id]])
        XCTAssertEqual(endToEnd.storedIds, [])
        let left = try await queue.plaintextErasures.pending(limit: 10)
        XCTAssertEqual(left, [])
    }

    /// L'app s'arrête juste après avoir rangé ce clair, avant toute reprise :
    /// l'ouverture suivante l'efface, et ne touche à aucun autre message.
    func test_aLateEnvelopeNeverReconsidered_isErasedAtTheNextOpening() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1"), ("srv_2", "srv_2")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)
        await janitor(endToEnd, queue, media: media).drain()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1"])
        await endToEnd.remember(content(), from: me, as: ["srv_2"])

        await janitor(endToEnd, queue, media: media).resume()

        XCTAssertEqual(media.discarded.map { $0.map(\.id) }, [[piece.id]])
        XCTAssertEqual(endToEnd.storedIds, ["srv_2"])
    }

    /// Le texte seul désigne les fichiers : illisible, il reste, et l'effacement se rejoue.
    func test_piecesThatCannotBeRead_deferTheErasure() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1"])
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)
        endToEnd.piecesFailure = CocoaError(.fileReadUnknown)

        await janitor(endToEnd, queue, media: media).drain()
        XCTAssertEqual(endToEnd.storedIds, ["srv_1"])

        endToEnd.piecesFailure = nil
        await janitor(endToEnd, queue, media: media).drain()
        XCTAssertEqual(media.discarded.map { $0.map(\.id) }, [[piece.id]])
        XCTAssertEqual(endToEnd.storedIds, [])
    }

    func test_anotherAccountsVault_keepsItsFiles() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging(), media = RecordingMaterializer()
        await endToEnd.remember(content([piece]), from: me, as: ["srv_1"])
        endToEnd.vaultAccount = "00000000000000000000cc33"
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)

        await janitor(endToEnd, queue, media: media).drain()

        XCTAssertEqual(media.discarded.count, 0)
    }

    /// #13060 — la passerelle qui annonce une suppression MASQUE la ligne ; le
    /// clair ne quitte le coffre que pour un effacement authentifié.
    func test_aDeletionAnnouncedByTheServer_keepsItsClearInTheVault() async throws {
        let queue = try await persistence(with: [("cid_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging()
        await endToEnd.remember(content(), from: me, as: ["cid_1", "srv_1"])
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date())

        await janitor(endToEnd, queue).drain()

        XCTAssertEqual(endToEnd.storedIds, ["cid_1", "srv_1"])
    }

    func test_anAuthenticatedDeletion_leavesTheVault_andTheQueue() async throws {
        let queue = try await persistence(with: [("cid_1", "srv_1"), ("cid_2", "srv_2")])
        let endToEnd = MockEndToEndMessaging()
        await endToEnd.remember(content(), from: me, as: ["cid_1", "srv_1", "srv_2"])
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)

        await janitor(endToEnd, queue).drain()

        XCTAssertEqual(endToEnd.storedIds, ["srv_2"])
        let left = try await queue.plaintextErasures.pending(limit: 10)
        XCTAssertEqual(left, [])
    }

    func test_aLocalDeletion_keepsItsClear_untilTheServerConfirmsIt() async throws {
        let queue = try await persistence(with: [("cid_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging()
        await endToEnd.remember(content(), from: me, as: ["cid_1", "srv_1"])
        try await queue.markDeletedAwaitingConfirmation(localId: "srv_1", deletedAt: Date())

        await janitor(endToEnd, queue).drain()
        XCTAssertEqual(endToEnd.storedIds, ["cid_1", "srv_1"], "une suppression pas encore acceptée peut se rétablir")

        try await queue.confirmDeletion(localId: "srv_1")
        await janitor(endToEnd, queue).drain()
        XCTAssertEqual(endToEnd.storedIds, [])
    }

    func test_aLocalDeletionRefusedLater_keepsItsClear() async throws {
        let queue = try await persistence(with: [("cid_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging()
        await endToEnd.remember(content(), from: me, as: ["srv_1"])
        try await queue.markDeletedAwaitingConfirmation(localId: "srv_1", deletedAt: Date())
        await janitor(endToEnd, queue).drain()

        try await queue.markUndeleted(localId: "srv_1")
        await janitor(endToEnd, queue).drain()

        XCTAssertEqual(endToEnd.storedIds, ["srv_1"])
    }

    func test_aRefusingVault_keepsTheErasuresForTheNextSession() async throws {
        let queue = try await persistence(with: [("cid_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging()
        endToEnd.erasureAccepted = false
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)

        await janitor(endToEnd, queue).drain()

        let left = try await queue.plaintextErasures.pending(limit: 10)
        XCTAssertEqual(Set(left), ["cid_1", "srv_1"])
    }

    func test_theVaultIsErasedOnlyForTheQueuesAccount() async throws {
        let queue = try await persistence(with: [("cid_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging()
        endToEnd.vaultAccount = "00000000000000000000cc33"
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)

        await janitor(endToEnd, queue).drain()

        let left = try await queue.plaintextErasures.pending(limit: 10)
        XCTAssertEqual(Set(left), ["cid_1", "srv_1"], "le coffre d'un autre compte ne se vide pas pour celui-ci")
    }

    /// Audit (M-2) — l'enveloppe d'un message supprimé pendant que l'appareil
    /// était hors ligne s'ouvre APRÈS l'effacement : son clair repart aussitôt.
    func test_anEnvelopeOpenedAfterTheErasure_leavesTheVaultAgain() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging()
        try await queue.markDeleted(localId: "srv_1", deletedAt: Date(), origin: .authenticated)
        await janitor(endToEnd, queue).drain()
        await endToEnd.remember(content(), from: me, as: ["srv_1"])

        await janitor(endToEnd, queue).reconsider("srv_1")

        XCTAssertEqual(endToEnd.storedIds, [])
    }

    func test_aLiveMessageOpened_isNotErased() async throws {
        let queue = try await persistence(with: [("srv_1", "srv_1")])
        let endToEnd = MockEndToEndMessaging()
        await endToEnd.remember(content(), from: me, as: ["srv_1"])

        await janitor(endToEnd, queue).reconsider("srv_1")

        XCTAssertEqual(endToEnd.storedIds, ["srv_1"])
    }
}
