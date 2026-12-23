import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// #25945 — dès que le serveur accepte le message, ma bulle désigne la pièce
/// téléversée, dont l'appareil a la copie. Attendre l'écho laissait la ligne
/// sur un fichier temporaire que l'app supprime.
@MainActor
final class SentAttachmentSettlingTests: XCTestCase {

    private let conversationId = "00000000000000000000ab25"
    private let userId = "00000000000000000000ab98"
    private let tempId = "cid_0f8f1f6e-6d0b-4c36-9a55-3f0f7d1c2b11"
    private let localVideo = "file:///tmp/sent-video.mp4"
    private let localPoster = "file:///tmp/sent-poster.jpg"
    private let storageKey = "2026/10/68c07400/film.mp4"

    private struct SUT {
        let viewModel: ConversationViewModel
        let store: MessagePersistenceActor
        let messageService: MockMessageService
    }

    private func makeSUT() async throws -> SUT {
        await CacheCoordinator.shared.messages.invalidate(for: conversationId)
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: userId, username: "envoi", displayName: "Envoi"))
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let store = MessagePersistenceActor(dbWriter: pool)
        let messageService = MockMessageService()
        let viewModel = ConversationViewModel(
            conversationId: conversationId, authManager: auth, messageService: messageService,
            conversationService: MockConversationService(), reactionService: MockReactionService(),
            reportService: MockReportService(), messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(persistence: store),
            networkMonitor: FakeNetworkMonitor(isOnline: true), offlineQueue: FakeOfflineMessageQueue()
        )
        viewModel.start()
        return SUT(viewModel: viewModel, store: store, messageService: messageService)
    }

    private func stage(_ sut: SUT, protection: MessageProtectionIntent) async throws {
        let local = MeeshyMessageAttachment(
            id: "local", fileName: "film.mp4", originalName: "film.mp4", mimeType: "video/mp4", fileSize: 4,
            fileUrl: localVideo, width: 1080, height: 1920, thumbnailUrl: localPoster, thumbHash: "hash", uploadedBy: userId
        )
        sut.viewModel.insertOptimisticMediaMessage(
            tempId: tempId, content: "", attachments: [local], messageType: .video, replyToId: nil, protection: protection
        )
        var staged = try await row(sut)
        for _ in 0..<100 where staged == nil {
            try await Task.sleep(for: .milliseconds(20))
            staged = try await row(sut)
        }
        XCTAssertEqual(staged?.fileUrl, localVideo)
    }

    private func send(_ sut: SUT, protection: MessageProtectionIntent) async -> Bool {
        let uploaded = MeeshyMessageAttachment(
            id: "srv_piece", fileName: "film.mp4", originalName: "film.mp4", mimeType: "video/mp4", fileSize: 4,
            fileUrl: storageKey, width: 1920, height: 1080, uploadedBy: userId
        )
        return await sut.viewModel.send(OutgoingMessage(
            conversationId: ConversationID(conversationId), content: "", relation: .none,
            attachments: OutgoingAttachments(ids: ["srv_piece"], previews: [uploaded]),
            protection: protection, reusedClientMessageId: MessageID(tempId)
        )).isAccepted
    }

    private func row(_ sut: SUT) async throws -> MeeshyMessageAttachment? {
        let record = try sut.store.messages(for: conversationId, limit: 5).first { $0.localId == tempId }
        return try record?.attachmentsJson.flatMap { try JSONDecoder().decode([MeeshyMessageAttachment].self, from: $0) }?.first
    }

    func test_send_acknowledged_rowPointsToTheUploadedPiece() async throws {
        let sut = try await makeSUT()
        try await stage(sut, protection: MessageProtectionIntent())

        let accepted = await send(sut, protection: MessageProtectionIntent())

        XCTAssertTrue(accepted)
        let piece = try await row(sut)
        XCTAssertEqual(piece?.id, "srv_piece")
        XCTAssertEqual(piece?.fileUrl, storageKey)
    }

    func test_send_acknowledged_whatTheBubbleShowsIsUnchanged() async throws {
        let sut = try await makeSUT()
        try await stage(sut, protection: MessageProtectionIntent())

        _ = await send(sut, protection: MessageProtectionIntent())

        let piece = try await row(sut)
        XCTAssertEqual(piece?.thumbnailUrl, localPoster)
        XCTAssertEqual(piece?.thumbHash, "hash")
        XCTAssertEqual(piece?.width, 1080)
        XCTAssertEqual(piece?.height, 1920)
    }

    func test_send_viewOnce_rowWaitsForTheServedAddress() async throws {
        let sut = try await makeSUT()
        let viewOnce = MessageProtectionIntent(isViewOnce: true)
        try await stage(sut, protection: viewOnce)

        _ = await send(sut, protection: viewOnce)

        let piece = try await row(sut)
        XCTAssertEqual(piece?.fileUrl, localVideo, "aucune copie n'est gardée sous l'adresse téléversée")
    }

    // MARK: - Le fichier local reste tant que la bulle le montre

    func test_pointsToLocalFile_rowReconciledUnderItsServerId_isStillTrue() {
        let shown = MeeshyMessage(
            id: "srv_message", conversationId: conversationId, senderId: userId, content: "",
            attachments: [MeeshyMessageAttachment(id: "local", mimeType: "video/mp4", fileUrl: localVideo)]
        )

        XCTAssertTrue(OptimisticRowLocality.pointsToLocalFile(tempId, serverId: "srv_message", in: [shown]))
        XCTAssertFalse(OptimisticRowLocality.pointsToLocalFile(tempId, serverId: nil, in: [shown]))
    }

    // MARK: - L'affiche de la vidéo envoyée (#25459)

    private func seedPoster(keepsCopy: Bool) async -> (video: String, served: String) {
        let name = UUID().uuidString.lowercased()
        let (video, served) = ("2026/10/68c07400/\(name).mp4", "2026/10/68c07400/\(name)_thumb.jpg")
        let poster = UIGraphicsImageRenderer(size: CGSize(width: 32, height: 32)).image { _ in }
        await SentPosterCache.seed(poster, videoUrl: video, servedThumbnailUrl: served, keepsCopy: keepsCopy)
        return ("thumb:" + TusUploadManager.renderCacheKey(forFileUrl: video), TusUploadManager.renderCacheKey(forFileUrl: served))
    }

    func test_seedPoster_staysOnTheDevice_whereTheBubbleReadsIt() async {
        let keys = await seedPoster(keepsCopy: true)

        XCTAssertNotNil(CacheCoordinator.thumbnailLocalFileURL(for: keys.video))
        XCTAssertNotNil(CacheCoordinator.imageLocalFileURL(for: keys.served))
    }

    func test_seedPoster_vanishingPiece_writesNothingToDisk() async {
        let keys = await seedPoster(keepsCopy: false)

        XCTAssertNil(CacheCoordinator.thumbnailLocalFileURL(for: keys.video))
        XCTAssertNil(CacheCoordinator.imageLocalFileURL(for: keys.served))
    }
}
