import XCTest
import UIKit
import GRDB
@testable import MeeshySDK
@testable import Meeshy

/// #22449 — une pièce sortie du Kernel n'a qu'UNE copie, dans tmp : le
/// brouillon durable (Documents, sauvegardé par iCloud) ne la recopie jamais,
/// et quitter la conversation l'efface tant qu'elle n'est pas partie. Hors
/// ligne, elle n'entre pas non plus dans l'outbox durable : elle ne part qu'en ligne.
@MainActor
final class KernelPieceDraftTests: XCTestCase {

    private let userId = "user-kernel-tests"

    private func kernelCopy(_ name: String = "contrat.pdf", mimeType: String = "application/pdf") throws -> ImportedFileCopy {
        let item = KernelPickedItem(data: Data("secret".utf8), name: name, mimeType: mimeType)
        let copy = try XCTUnwrap(ComposerFileImporter.importKernelExits([item]).copies.first)
        addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) }
        return copy
    }

    private func looseCopy() throws -> ImportedFileCopy {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("kernel-draft-\(UUID().uuidString).jpg")
        try Data("photo".utf8).write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return ImportedFileCopy(tempURL: url, fileName: "photo.jpg", mimeType: "image/jpeg", fileSize: 5)
    }

    func test_kernelExitCopy_isMarkedAsComingFromTheKernel() throws {
        XCTAssertTrue(try kernelCopy().isKernelExit)
        XCTAssertFalse(try looseCopy().isKernelExit)
    }

    func test_backgroundDraft_neverCopiesAKernelPiece_intoTheDurableStore() throws {
        let conversationId = "conv-\(UUID().uuidString)"
        addTeardownBlock { MessageDraftMediaStore.purge(userId: self.userId, conversationId: conversationId) }
        var state = ConversationComposerState()
        state.appendFilePiece(try kernelCopy())

        MessageDraftMediaStore.persist(draftOf: state, userId: userId, conversationId: conversationId)

        let dir = MessageDraftMediaStore.directory(userId: userId, conversationId: conversationId)
        let stored = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        XCTAssertTrue(stored.isEmpty, "une pièce du Kernel a été recopiée en clair sous Documents : \(stored)")
    }

    func test_backgroundDraft_keepsTheOtherPieces() throws {
        let conversationId = "conv-\(UUID().uuidString)"
        addTeardownBlock { MessageDraftMediaStore.purge(userId: self.userId, conversationId: conversationId) }
        var state = ConversationComposerState()
        let ordinary = state.appendFilePiece(try looseCopy())
        state.appendFilePiece(try kernelCopy())

        let refs = MessageDraftMediaStore.persist(draftOf: state, userId: userId, conversationId: conversationId)

        XCTAssertEqual(refs.map(\.attachmentId), [ordinary])
    }

    func test_leavingTheConversation_erasesTheKernelPieceStillOnTheTray_andKeepsTheOthers() throws {
        var state = ConversationComposerState()
        let kernel = try kernelCopy()
        let ordinary = try looseCopy()
        let kept = state.appendFilePiece(ordinary)
        state.appendFilePiece(kernel)

        state.discardKernelPieces()

        XCTAssertFalse(FileManager.default.fileExists(atPath: kernel.tempURL.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: ordinary.tempURL.path))
        XCTAssertEqual(state.pendingAttachments.map(\.id), [kept])
        XCTAssertTrue(state.kernelPieceIds.isEmpty)
    }

    func test_leavingTheConversation_afterSending_leavesTheUploadingFileAlone() throws {
        var state = ConversationComposerState()
        let kernel = try kernelCopy()
        state.appendFilePiece(kernel)
        state.pendingAttachments.removeAll()

        state.discardKernelPieces()

        XCTAssertTrue(FileManager.default.fileExists(atPath: kernel.tempURL.path))
    }

    // MARK: - L'outbox durable (Documents/pending-media) ne reçoit jamais une pièce du Kernel

    private struct NoRelocation: PendingBubbleMediaRelocating {
        func relocate(tempId: String, attachments: [MeeshyMessageAttachment], toStoredPaths storedPaths: [String]) async {}
    }

    private func kernelGroup(_ copy: ImportedFileCopy, tempId: String) -> (OutgoingMediaGroup, [String: URL]) {
        let piece = MeeshyMessageAttachment(id: "att-kernel", fileName: copy.fileName, originalName: copy.fileName,
                                            mimeType: copy.mimeType, fileSize: copy.fileSize, fileUrl: copy.tempURL.absoluteString)
        let group = MultiAttachmentSendPlanner.PlannedMessage(kind: .visual, attachments: [piece], text: nil, carriesReply: false)
        let send = OutgoingMediaGroup(group: group, tempId: tempId, locals: [piece], carriesKernelPiece: true)
        return (send, ["att-kernel": copy.tempURL])
    }

    func test_offlineSend_neverWritesAKernelPiece_underDocuments() async throws {
        let queue = FakeOfflineMessageQueue()
        let cid = "cid_\(UUID().uuidString.lowercased())"
        let (send, files) = kernelGroup(try kernelCopy(), tempId: cid)
        let outbox = AttachmentGroupOutbox(conversationId: "00000000000000000000c151", originalLanguage: "fr",
                                           replyToId: nil, protection: .none, mediaQueue: queue, relocator: NoRelocation())

        let queued = await outbox.enqueueOffline(send, mediaFiles: files)

        XCTAssertFalse(queued)
        let documents = try XCTUnwrap(FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first)
        let pending = documents.appendingPathComponent("pending-media/\(cid)")
        XCTAssertFalse(FileManager.default.fileExists(atPath: pending.path), "une pièce du Kernel a été recopiée en clair sous Documents")
        let calls = await queue.enqueuedMediaCalls
        XCTAssertTrue(calls.isEmpty)
    }

    func test_onlineFailure_neverRequeuesAKernelPiece_intoTheDurableOutbox() async throws {
        let queue = FakeOfflineMessageQueue()
        let (send, files) = kernelGroup(try kernelCopy(), tempId: "cid_kernel_requeue")
        let outbox = AttachmentGroupOutbox(conversationId: "00000000000000000000c151", originalLanguage: "fr",
                                           replyToId: nil, protection: .none, mediaQueue: queue, relocator: NoRelocation())

        let requeued = await outbox.requeueAfterOnlineFailure(send, mediaFiles: files)

        XCTAssertFalse(requeued)
        let calls = await queue.enqueuedMediaCalls
        XCTAssertTrue(calls.isEmpty)
    }

    /// Un serveur en panne n'est pas une absence de réseau, et un refus n'est ni l'un ni l'autre (#26581).
    func test_unsentReason_tellsTheNetworkFromAServerThatIsDown() {
        let silent = String(localized: "kernel.error.serverSilent")
        let down: [any Error] = [
            URLError.unreadableUpload(status: 503), URLError(.timedOut), URLError(.cannotConnectToHost),
            TusResumeRetriableError(), MeeshyError.server(statusCode: 502, message: ""),
        ]
        for error in down { XCTAssertEqual(KernelPieceCopy.unsentReason(error, isOnline: true), silent, "\(error)") }
        let refused: [any Error] = [
            URLError.unreadableUpload(status: 403), MeeshyError.auth(.sessionExpired), CancellationError(),
        ]
        for error in refused { XCTAssertNil(KernelPieceCopy.unsentReason(error, isOnline: true), "\(error)") }
        XCTAssertEqual(KernelPieceCopy.unsentReason(URLError(.timedOut), isOnline: false), KernelPieceCopy.onlineOnly)
        XCTAssertEqual(KernelPieceCopy.unsentReason(URLError(.notConnectedToInternet), isOnline: true), KernelPieceCopy.onlineOnly)
    }

    func test_sendable_marksOnlyTheGroupCarryingAKernelPiece() throws {
        var state = ConversationComposerState()
        let ordinary = state.appendFilePiece(try looseCopy())
        let kernel = state.appendFilePiece(try kernelCopy())
        let plan = state.pendingAttachments.map {
            MultiAttachmentSendPlanner.PlannedMessage(kind: .visual, attachments: [$0], text: nil, carriesReply: false)
        }

        let sends = OutgoingMediaGroup.sendable(plan: plan, mediaFiles: state.pendingMediaFiles, thumbnails: [:],
                                                currentUserId: "me", senderColor: "#000000",
                                                kernelPieceIds: state.kernelPieceIds)

        XCTAssertEqual(sends.map(\.group.attachments.first?.id), [ordinary, kernel])
        XCTAssertEqual(sends.map(\.carriesKernelPiece), [false, true])
        XCTAssertTrue(state.carriesKernelPiece)
    }

    // MARK: - La retouche garde la protection de la pièce

    func test_retouchOfAKernelPiece_writesItsDerivativeWithCompleteProtection() throws {
        var state = ConversationComposerState()
        let ordinary = state.appendFilePiece(try looseCopy())
        let kernel = state.appendFilePiece(try kernelCopy())

        XCTAssertTrue(state.retouchWritingOptions(for: kernel).contains(.completeFileProtection))
        XCTAssertTrue(state.retouchWritingOptions(for: kernel).contains(.atomic))
        XCTAssertFalse(state.retouchWritingOptions(for: ordinary).contains(.completeFileProtection))
    }

    /// #26581 — la retouche, qui que ce soit qui l'écrive, reste dans le dossier que le lancement suivant vide.
    func test_retouchOfAKernelPiece_joinsItsCopies() throws {
        var state = ConversationComposerState()
        let ordinary = state.appendFilePiece(try looseCopy())
        let kernel = state.appendFilePiece(try kernelCopy("clip.mp4", mimeType: "video/mp4"))
        let rendered = FileManager.default.temporaryDirectory.appendingPathComponent("rendu-\(UUID().uuidString).mov")
        try Data("rendu".utf8).write(to: rendered)

        let kept = state.adoptRetouchedFile(rendered, of: ordinary)
        let adopted = state.adoptRetouchedFile(rendered, of: kernel)
        addTeardownBlock { try? FileManager.default.removeItem(at: adopted) }

        XCTAssertEqual(kept, rendered)
        XCTAssertTrue(KernelExitFile.holds(adopted))
        XCTAssertEqual(try Data(contentsOf: adopted), Data("rendu".utf8))
        XCTAssertFalse(FileManager.default.fileExists(atPath: rendered.path), "aucune seconde copie en clair")
        XCTAssertTrue(KernelExitFile.holds(state.retouchFolder(for: kernel).appendingPathComponent("a.jpg")))
        XCTAssertFalse(KernelExitFile.holds(state.retouchFolder(for: ordinary).appendingPathComponent("a.jpg")))
    }

    /// Le cache d'images vit sur l'appareil au-delà de l'envoi : la photo du Kernel n'y entre pas, sa bulle lit sa copie.
    func test_bubbleOfAKernelPhoto_leavesNothingInTheImageCache() async throws {
        let image = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { UIColor.red.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 4, height: 4)) }
        let jpeg = try XCTUnwrap(image.jpegData(compressionQuality: 0.8))
        let kernel = try kernelCopy("plage.jpg", mimeType: "image/jpeg"), ordinary = try looseCopy()
        for copy in [kernel, ordinary] { try jpeg.write(to: copy.tempURL) }
        var state = ConversationComposerState()
        let ids = [state.appendFilePiece(kernel), state.appendFilePiece(ordinary)]
        let plan = [MultiAttachmentSendPlanner.PlannedMessage(kind: .visual, attachments: state.pendingAttachments, text: nil, carriesReply: false)]

        let sends = OutgoingMediaGroup.sendable(plan: plan, mediaFiles: state.pendingMediaFiles, thumbnails: Dictionary(uniqueKeysWithValues: ids.map { ($0, image) }),
                                                currentUserId: "me", senderColor: "#000000", kernelPieceIds: state.kernelPieceIds)

        let addresses = [kernel, ordinary].map(\.tempURL.absoluteString)
        XCTAssertEqual(sends.first?.locals.map { $0.thumbnailUrl ?? "" }, addresses, "chaque bulle montre son fichier")
        XCTAssertNil(DiskCacheStore.cachedImage(for: addresses[0]))
        XCTAssertNotNil(DiskCacheStore.cachedImage(for: addresses[1]))
        let cache = CacheCoordinator.shared.images
        for _ in 0..<200 where await !cache.isCached(addresses[1]) { try await Task.sleep(for: .milliseconds(20)) }
        let kept = await cache.isCached(addresses[1]), leaked = await cache.isCached(addresses[0])
        await cache.remove(for: addresses[1])
        XCTAssertTrue(kept)
        XCTAssertFalse(leaked)
    }

    /// Téléversée, la photo attend encore que son message soit accepté. Refusé puis retiré, il ne laisse rien ici.
    func test_uploadedKernelPhoto_leavesNothingInTheCommonCache_untilItsMessageIsAccepted() async throws {
        for fromKernel in [true, false] {
            let image = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { UIColor.red.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 4, height: 4)) }
            let copy = fromKernel ? try kernelCopy("plage.jpg", mimeType: "image/jpeg") : try looseCopy()
            try XCTUnwrap(image.jpegData(compressionQuality: 0.8)).write(to: copy.tempURL)
            // La bulle a montré le fichier : son image est en mémoire.
            DiskCacheStore.cacheImageForPreview(image, key: copy.tempURL.absoluteString)
            let (group, files) = kernelGroup(copy, tempId: "cid_\(UUID().uuidString.lowercased())")
            var send = group
            send.carriesKernelPiece = fromKernel
            let name = UUID().uuidString.lowercased()
            let served = ["2026/12/\(name).jpg", "2026/12/\(name)_thumb.jpg"]
            let uploader = TusMediaGroupUploader(uploader: try tusServer(serving: served), credential: .bearer("jeton"), thumbnails: ["att-kernel": image])

            let uploaded = try await uploader.upload(
                send, items: MediaGroupUploadItem.items(for: send, mediaFiles: files, thumbnails: [:], transcriptions: [:]),
                currentUserId: "me", didPromote: { _, _ in })

            XCTAssertEqual(uploaded.attachments.map(\.fileUrl), [served[0]])
            for key in served.map({ TusUploadManager.renderCacheKey(forFileUrl: $0) }) {
                XCTAssertEqual(CacheCoordinator.imageLocalFileURL(for: key) == nil, fromKernel, key)
                XCTAssertEqual(DiskCacheStore.cachedImage(for: key) == nil, fromKernel, key)
                await CacheCoordinator.shared.images.remove(for: key)
            }
        }
    }

    private func tusServer(serving served: [String]) throws -> TusUploadManager {
        UploadedAtOnce.answer = Data("""
        {"success":true,"data":{"attachment":{"id":"srv","fileName":"plage.jpg","mimeType":"image/jpeg","fileSize":128,\
        "fileUrl":"\(served[0])","thumbnailUrl":"\(served[1])"}}}
        """.utf8)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [UploadedAtOnce.self]
        let database = try DatabaseQueue()
        try database.write { try V6TusUploadCheckpointMigration().migrate($0) }
        return TusUploadManager(baseURL: try XCTUnwrap(URL(string: "https://stub.meeshy.test")), urlSession: URLSession(configuration: configuration),
                                checkpointStore: TusUploadCheckpointStore(pool: database), refreshAuthSession: { $0 })
    }

    func test_posterOfAKernelVideo_joinsItsCopies() throws {
        var state = ConversationComposerState()
        let kernel = state.appendFilePiece(try kernelCopy("clip.mp4", mimeType: "video/mp4"))
        let plan = [MultiAttachmentSendPlanner.PlannedMessage(kind: .visual, attachments: state.pendingAttachments, text: nil, carriesReply: false)]
        let poster = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { _ in }

        let sends = OutgoingMediaGroup.sendable(plan: plan, mediaFiles: state.pendingMediaFiles, thumbnails: [kernel: poster],
                                                currentUserId: "me", senderColor: "#000000", kernelPieceIds: state.kernelPieceIds)

        let address = try XCTUnwrap(sends.first?.locals.first?.thumbnailUrl)
        let file = try XCTUnwrap(URL(string: address))
        addTeardownBlock { try? FileManager.default.removeItem(at: file) }
        XCTAssertTrue(KernelExitFile.holds(file))
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
    }

    func test_retouchWrite_honoursTheRequestedOptions() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("retouche-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        let image = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { _ in }

        let written = await ConversationImageRetouche.writeEdited(image, directory: directory,
                                                                   options: [.atomic, .completeFileProtection])

        XCTAssertNotNil(written)
        XCTAssertGreaterThan(written?.byteCount ?? 0, 0)
    }
}

/// Le serveur accepte le fichier entier dès l'ouverture de sa session.
private final class UploadedAtOnce: URLProtocol {
    nonisolated(unsafe) static var answer = Data()

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [:]) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.answer)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
