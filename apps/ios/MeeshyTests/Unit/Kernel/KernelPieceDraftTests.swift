import XCTest
import MeeshySDK
@testable import Meeshy

/// #22449 — une pièce sortie du Kernel n'a qu'UNE copie, dans tmp : le
/// brouillon durable (Documents, sauvegardé par iCloud) ne la recopie jamais,
/// et quitter la conversation l'efface tant qu'elle n'est pas partie.
@MainActor
final class KernelPieceDraftTests: XCTestCase {

    private let userId = "user-kernel-tests"

    private func kernelCopy(_ name: String = "contrat.pdf") throws -> ImportedFileCopy {
        let item = KernelPickedItem(data: Data("secret".utf8), name: name, mimeType: "application/pdf")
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
}
