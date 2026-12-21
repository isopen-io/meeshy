import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// **Le composeur ne relit plus tout le fil quinze fois par rendu** (#22105).
///
/// `composerBar` lit `endToEndPieceRefusal` une quinzaine de fois par rendu, et
/// chaque lecture parcourait le fil quatre fois pour y chercher une trace du
/// bout en bout. Le résumé du fil se calcule désormais en UNE passe et ne se
/// recalcule qu'à une révision de `messages` — sans jamais rouvrir le clair
/// d'une conversation qui affiche un message chiffré (#12949, fail-closed).
@MainActor
final class ConversationEndToEndSealCacheTests: XCTestCase {

    private let conversationId = "00000000000000000000ce21"
    private let userId = "00000000000000000000ce22"
    private let peerId = "00000000000000000000ce23"

    private func makeViewModel(isDirect: Bool = false) throws -> ConversationViewModel {
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: userId, username: "sceau", displayName: "Sceau"))
        let messageService = MockMessageService()
        let socket = MockMessageSocket()
        socket.isConnected = false
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let persistence = MessagePersistenceActor(dbWriter: pool)
        return ConversationViewModel(
            conversationId: conversationId,
            isDirect: isDirect,
            participantUserId: peerId,
            encryptionMode: nil,
            authManager: auth,
            messageService: messageService,
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            messageSocket: socket,
            dependencies: ConversationDependencies(
                persistence: persistence,
                collaborators: ConversationCollaborators(
                    persistence: persistence, syncEngine: ConversationSyncEngine.shared,
                    messageService: messageService, regimeLedger: EndToEndRegimeLedger(),
                    encryptionService: MockConversationEncryptionService()
                )
            ),
            networkMonitor: FakeNetworkMonitor(isOnline: true),
            offlineQueue: FakeOfflineMessageQueue(),
            endToEnd: MockEndToEndMessaging()
        )
    }

    private func clearTrail(count: Int) -> [Message] {
        (0..<count).map { index in
            Message(
                id: String(format: "%024x", index + 1), conversationId: conversationId, senderId: peerId,
                content: "message \(index)", messageSource: .user,
                createdAt: Date(timeIntervalSince1970: TimeInterval(index))
            )
        }
    }

    private func endToEndMessage(at seconds: TimeInterval) -> Message {
        Message(
            id: "00000000000000000000ee01", conversationId: conversationId, senderId: peerId, content: "",
            messageSource: .user, isEncrypted: true, encryptionMode: "e2ee",
            createdAt: Date(timeIntervalSince1970: seconds)
        )
    }

    // MARK: - (1) quinze lectures, un parcours

    func test_endToEndPieceRefusal_quinzeLecturesSansMutation_unSeulParcoursDuFil() throws {
        let viewModel = try makeViewModel()
        viewModel.messages = clearTrail(count: 2_000)
        var passes = 0
        viewModel.derived.summarizeTrail = { trail in
            passes += 1
            return EndToEndTrailSummary(trail: trail)
        }

        let refusals = (0..<15).map { _ in viewModel.endToEndPieceRefusal }

        XCTAssertEqual(passes, 1, "quinze lectures sans révision du fil ne le parcourent qu'une fois")
        XCTAssertTrue(refusals.allSatisfy { $0 == nil }, "une conversation en clair n'a aucun refus de pièce")
    }

    // MARK: - (2) la révision invalide, le refus apparaît (#12949)

    func test_endToEndPieceRefusal_unMessageChiffreArrive_leResumeSInvalideEtLeRefusApparait() throws {
        let viewModel = try makeViewModel()
        viewModel.messages = clearTrail(count: 2_000)
        XCTAssertNil(viewModel.endToEndPieceRefusal)

        viewModel.messages.append(endToEndMessage(at: 5_000))

        XCTAssertEqual(viewModel.endToEndPieceRefusal, .contentUnsealable,
                       "un message chiffré de bout en bout affiché ferme les portes de pièce")
    }

    func test_endToEndPieceRefusal_unMessageMuteEnChiffreSurPlace_leRefusApparait() throws {
        let viewModel = try makeViewModel()
        viewModel.messages = clearTrail(count: 20)
        XCTAssertNil(viewModel.endToEndPieceRefusal)

        viewModel.messages[7].isEncrypted = true
        viewModel.messages[7].encryptionMode = "e2ee"

        XCTAssertEqual(viewModel.endToEndPieceRefusal, .contentUnsealable,
                       "une mutation EN PLACE d'un message est une révision du fil")
    }

    func test_endToEndPieceRefusal_leMessageChiffreRetireDuFil_leRefusResteParLaMemoire() throws {
        let viewModel = try makeViewModel(isDirect: true)
        var acknowledged = endToEndMessage(at: 5_000)
        acknowledged.deliveryStatus = .read
        viewModel.messages = clearTrail(count: 20) + [acknowledged]
        XCTAssertEqual(viewModel.endToEndPieceRefusal, .contentUnsealable)

        viewModel.messages = clearTrail(count: 20)

        XCTAssertEqual(viewModel.endToEndPieceRefusal, .contentUnsealable,
                       "une conversation vue chiffrée de bout en bout ne repasse jamais en clair (#12949)")
    }

    // MARK: - Le résumé tient les quatre lectures du fil

    func test_trailSummary_uneSeulePasse_rendLesQuatreVerdictsDuFil() {
        let activation = Message(
            conversationId: conversationId, content: "Chiffrement activé", messageSource: .system,
            createdAt: Date(timeIntervalSince1970: 300),
            encryptionSwitchNotice: EncryptionSwitchNoticeMetadata(kind: EncryptionSwitchNoticeMetadata.enabledKind, epoch: 1, mode: "e2ee")
        )
        var proven = endToEndMessage(at: 400)
        proven.deliveryStatus = .sent
        var pending = endToEndMessage(at: 200)
        pending.deliveryStatus = .sending
        let ambiguous = Message(
            conversationId: conversationId, senderId: peerId, content: "", messageSource: .user,
            isEncrypted: true, createdAt: Date(timeIntervalSince1970: 500)
        )
        let trail = clearTrail(count: 5) + [activation, proven, pending, ambiguous]

        let summary = EndToEndTrailSummary(trail: trail)

        XCTAssertEqual(summary.activationShownAt, Date(timeIntervalSince1970: 300))
        XCTAssertEqual(summary.endToEndMessageShownAt, Date(timeIntervalSince1970: 200))
        XCTAssertEqual(summary.acknowledgedEndToEndMessageShownAt, Date(timeIntervalSince1970: 400))
        XCTAssertTrue(summary.ambiguousEncryptedMessageShown)
        XCTAssertEqual(summary.endToEndShownAt, Date(timeIntervalSince1970: 200))
        XCTAssertEqual(EndToEndTrailSummary(trail: clearTrail(count: 3)), .empty)
    }

    // MARK: - Mesure (#22105)

    func test_measure_quinzeLecturesDuRefus_surUnFilDe2000Messages() throws {
        let viewModel = try makeViewModel()
        viewModel.messages = clearTrail(count: 2_000)
        measure {
            for _ in 0..<15 { _ = viewModel.endToEndPieceRefusal }
        }
    }
}
