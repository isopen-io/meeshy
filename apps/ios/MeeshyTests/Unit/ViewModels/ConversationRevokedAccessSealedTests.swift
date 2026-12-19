import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// #24409 — `conversation:obsoleted`, `conversation:join-error` (refus
/// d'appartenance) et un 403 REST ne sont signés par personne. Sur une
/// conversation chiffrée de bout en bout, ils FERMENT le fil ouvert sans
/// supprimer ses lignes : un serveur compromis ne fait pas détruire la copie
/// locale. Une conversation en clair garde l'oubli complet (ses données se
/// resservent).
@MainActor
final class ConversationRevokedAccessSealedTests: XCTestCase {

    private let conversationId = "000000000000000000000241"

    private struct SUT {
        let viewModel: ConversationViewModel
        let socket: MockMessageSocket
        let service: MockMessageService
        let pool: DatabaseQueue
    }

    private func makeSUT(remembered: ServedSignalAdmission.ConversationSeals? = nil) throws -> SUT {
        let pool = try MessageStoreObservationHelper.makeInMemoryDatabase()
        let persistence = MessagePersistenceActor(dbWriter: pool, conversationSeals: remembered)
        let authManager = MockAuthManager()
        authManager.simulateLoggedIn(
            user: MeeshyUser(id: "000000000000000000000099", username: "me", displayName: "Me")
        )
        let socket = MockMessageSocket()
        let service = MockMessageService()
        let viewModel = ConversationViewModel(
            conversationId: conversationId,
            unreadCount: 0,
            isDirect: false,
            participantUserId: nil,
            anonymousSession: nil,
            authManager: authManager,
            messageService: service,
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            messageSocket: socket,
            dependencies: ConversationDependencies(persistence: persistence)
        )
        return SUT(viewModel: viewModel, socket: socket, service: service, pool: pool)
    }

    private func seedSealedRow(_ localId: String, in pool: DatabaseQueue) async throws {
        var record = MessageStoreObservationHelper.makeRecord(
            localId: localId, conversationId: conversationId, content: E2EEWire.contentPlaceholder
        )
        record.isEncrypted = true
        record.encryptionMode = E2EEWire.mode
        let sealed = record
        try await pool.write { db in try sealed.insert(db) }
    }

    private func seedClearRow(_ localId: String, in pool: DatabaseQueue) async throws {
        let record = MessageStoreObservationHelper.makeRecord(localId: localId, conversationId: conversationId)
        try await pool.write { db in try record.insert(db) }
    }

    private func membershipDenied() throws -> ConversationJoinErrorEvent {
        let json = Data("""
        {"conversationId":"\(conversationId)","reason":"not_a_member","message":"Vous n'êtes pas membre de cette conversation"}
        """.utf8)
        return try JSONDecoder().decode(ConversationJoinErrorEvent.self, from: json)
    }

    private func obsoleted() -> ConversationObsoletedEvent {
        ConversationObsoletedEvent(
            conversationId: conversationId,
            obsoletedBy: "000000000000000000000002",
            obsoletedAt: "2026-12-18T10:00:00.000Z",
            purgeAfter: "2026-12-20T10:00:00.000Z"
        )
    }

    // MARK: - Conversation chiffrée de bout en bout : le fil se ferme, les lignes restent

    func test_obsoleted_conversationChiffreeDeBoutEnBout_fermeLeFilSansSupprimerSesLignes() async throws {
        let sut = try makeSUT()
        try await seedSealedRow("msg-sealed", in: sut.pool)
        sut.viewModel.start()

        sut.socket.conversationObsoleted.send(obsoleted())

        let revoked = await MessageStoreObservationHelper.awaitCondition { sut.viewModel.accessRevoked }
        XCTAssertTrue(revoked)
        let row = try await MessageStoreObservationHelper.fetchRecord(localId: "msg-sealed", from: sut.pool)
        XCTAssertNotNil(row)
    }

    func test_joinErrorMembershipDenied_conversationChiffreeDeBoutEnBout_fermeLeFilSansSupprimerSesLignes() async throws {
        let sut = try makeSUT()
        try await seedSealedRow("msg-sealed", in: sut.pool)
        sut.viewModel.start()

        sut.socket.conversationJoinError.send(try membershipDenied())

        let revoked = await MessageStoreObservationHelper.awaitCondition { sut.viewModel.accessRevoked }
        XCTAssertTrue(revoked)
        let row = try await MessageStoreObservationHelper.fetchRecord(localId: "msg-sealed", from: sut.pool)
        XCTAssertNotNil(row)
    }

    func test_rest403_conversationChiffreeDeBoutEnBout_fermeLeFilSansSupprimerSesLignes() async throws {
        let sut = try makeSUT()
        try await seedSealedRow("msg-sealed", in: sut.pool)
        sut.service.listResult = .failure(MeeshyError.forbidden(reason: "Exclu du groupe", body: nil))

        await sut.viewModel.refreshMessagesFromAPI()

        XCTAssertTrue(sut.viewModel.accessRevoked)
        XCTAssertEqual(sut.viewModel.error, "Exclu du groupe")
        let row = try await MessageStoreObservationHelper.fetchRecord(localId: "msg-sealed", from: sut.pool)
        XCTAssertNotNil(row)
    }

    func test_accesRevoque_conversationAppriseParLaMemoireDuCompte_gardeSesLignesEcritesAvantLActivation() async throws {
        let sealedId = conversationId
        let sut = try makeSUT(remembered: { $0 == sealedId })
        try await seedClearRow("msg-before", in: sut.pool)

        await sut.viewModel.handleAccessRevoked(reason: nil)

        XCTAssertTrue(sut.viewModel.accessRevoked)
        let row = try await MessageStoreObservationHelper.fetchRecord(localId: "msg-before", from: sut.pool)
        XCTAssertNotNil(row)
    }

    // MARK: - Conversation en clair : l'oubli complet, comme avant

    func test_obsoleted_conversationEnClair_fermeLeFilEtOublieSesLignes() async throws {
        let sut = try makeSUT()
        try await seedClearRow("msg-clear", in: sut.pool)
        sut.viewModel.start()

        sut.socket.conversationObsoleted.send(obsoleted())

        let revoked = await MessageStoreObservationHelper.awaitCondition { sut.viewModel.accessRevoked }
        XCTAssertTrue(revoked)
        let row = try await MessageStoreObservationHelper.fetchRecord(localId: "msg-clear", from: sut.pool)
        XCTAssertNil(row)
    }

    func test_rest403_conversationEnClair_fermeLeFilEtOublieSesLignes() async throws {
        let sut = try makeSUT()
        try await seedClearRow("msg-clear", in: sut.pool)
        sut.service.listResult = .failure(MeeshyError.forbidden(reason: "Exclu du groupe", body: nil))

        await sut.viewModel.refreshMessagesFromAPI()

        XCTAssertTrue(sut.viewModel.accessRevoked)
        let row = try await MessageStoreObservationHelper.fetchRecord(localId: "msg-clear", from: sut.pool)
        XCTAssertNil(row)
    }
}
