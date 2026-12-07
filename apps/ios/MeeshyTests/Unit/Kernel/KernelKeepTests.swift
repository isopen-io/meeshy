import XCTest
import MeeshySDK
@testable import Meeshy

private final class StubKeepResolver: MediaSaveSourceResolving, @unchecked Sendable {
    var result: Result<URL, Error> = .failure(MediaSaveError.sourceUnavailable)
    private(set) var calls = 0

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        calls += 1
        return try result.get()
    }
}

/// #22453 — « Ajouter au Kernel » s'offre là où « Enregistrer » s'offre, et
/// seulement si le Kernel est disponible : jamais grisé, simplement absent.
@MainActor
final class KernelKeepTests: XCTestCase {

    // MARK: - Fabriques

    private func photo(_ id: String = "p1", isViewOnce: Bool = false, isBlurred: Bool = false) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "\(id).jpg", mimeType: "image/jpeg",
                          fileUrl: "https://staging.meeshy.me/\(id).jpg",
                          isViewOnce: isViewOnce, isBlurred: isBlurred, width: 1200, height: 800)
    }

    private func message(_ attachments: [MessageAttachment], isViewOnce: Bool = false) -> Message {
        var msg = Message(id: "m1", conversationId: "c1", senderId: "u2", content: "",
                          attachments: attachments, senderName: "Demo")
        msg.isViewOnce = isViewOnce
        return msg
    }

    private func singlePhotoMenu(offersKernel: Bool, exits: MessageExitOffer = .unrestricted,
                                 isViewOnce: Bool = false, isBlurred: Bool = false) -> MessageMenuContext {
        var ctx = MessageMenuContext(isMine: false, canEdit: false, canDelete: false,
                                     hasText: false, hasMedia: true, hasTimebasedMedia: false,
                                     isPinned: false, isStarred: false, isEdited: false,
                                     hasEditRevisions: false, saveableAttachmentCount: 1, exits: exits)
        ctx.offersKernel = offersKernel
        ctx.isViewOnce = isViewOnce
        ctx.isBlurred = isBlurred
        return ctx
    }

    // MARK: - G1 : l'appui long d'un message

    func test_primaryActions_singlePhoto_offersKeepInKernelRightAfterSave() throws {
        let actions = MessageActionResolver.primaryActions(singlePhotoMenu(offersKernel: true))
        let save = try XCTUnwrap(actions.firstIndex(of: .saveMedia))
        XCTAssertEqual(actions[save + 1], .keepInKernel)
    }

    func test_primaryActions_kernelUnavailable_offersNoKeep() {
        XCTAssertFalse(MessageActionResolver.primaryActions(singlePhotoMenu(offersKernel: false)).contains(.keepInKernel))
    }

    func test_primaryActions_viewOncePhoto_offersNoKeep() {
        let ctx = singlePhotoMenu(offersKernel: true, exits: MessageExitOffer(law: .viewOnce, holdsBlur: false, isEncrypted: false),
                                  isViewOnce: true)
        XCTAssertFalse(MessageActionResolver.primaryActions(ctx).contains(.keepInKernel))
    }

    func test_primaryActions_blurredOrFlame_offersNoKeep() {
        let blurred = singlePhotoMenu(offersKernel: true, exits: MessageExitOffer(law: .ordinary, holdsBlur: true, isEncrypted: false),
                                      isBlurred: true)
        let flame = singlePhotoMenu(offersKernel: true, exits: MessageExitOffer(law: .afterReadFlame, holdsBlur: false, isEncrypted: false))
        XCTAssertFalse(MessageActionResolver.primaryActions(blurred).contains(.keepInKernel))
        XCTAssertFalse(MessageActionResolver.primaryActions(flame).contains(.keepInKernel))
    }

    /// La conversation chiffrée de bout en bout l'offre : le média est rechiffré
    /// pour le Kernel sur l'appareil, sans repasser en clair par le serveur.
    func test_primaryActions_encryptedConversation_stillOffersKeep() {
        let ctx = singlePhotoMenu(offersKernel: true, exits: MessageExitOffer(law: .ordinary, holdsBlur: false, isEncrypted: true))
        XCTAssertTrue(MessageActionResolver.primaryActions(ctx).contains(.keepInKernel))
    }

    func test_keepInKernel_hasItsOwnVerb() {
        XCTAssertEqual(PrimaryAction.keepInKernel.verb, .keepInKernel)
        XCTAssertEqual(MessageActionVerb.keepInKernel.symbol, "lock.square.stack")
        XCTAssertFalse(MessageActionVerb.keepInKernel.label.isEmpty)
    }

    // MARK: - Le menu d'une pièce

    func test_pieceMenu_clearPiece_offersKeepRightAfterSave() {
        var ctx = MessagePieceMenu.Context(isProtected: false, exits: .unrestricted, canDelete: false)
        ctx.offersKernel = true
        XCTAssertEqual(MessagePieceMenu.actions(ctx), [.replyToPiece, .forwardPiece, .saveMedia, .keepInKernel, .wholeMessage])
    }

    func test_pieceMenu_protectedPiece_orKernelUnavailable_offersNoKeep() {
        var protected = MessagePieceMenu.Context(isProtected: true, exits: .unrestricted, canDelete: false)
        protected.offersKernel = true
        let unavailable = MessagePieceMenu.Context(isProtected: false, exits: .unrestricted, canDelete: false)
        XCTAssertFalse(MessagePieceMenu.actions(protected).contains(.keepInKernel))
        XCTAssertFalse(MessagePieceMenu.actions(unavailable).contains(.keepInKernel))
    }

    // MARK: - Disponibilité (serveur ET client)

    func test_isKeepOffered_needsTheServerAndTheClient() {
        XCTAssertTrue(KernelEntryAvailability.offersKeep(.served, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.offersKeep(.served, hasClient: false))
        XCTAssertFalse(KernelEntryAvailability.offersKeep(.unknown, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.offersKeep(.absent, hasClient: true))
    }

    // MARK: - G6 : ce qui part vers la feuille

    func test_keepRequest_carriesTheMimeTypeOfThePiece() {
        let request = MessageExitTransport.saveRequest(for: message([photo()]))
        XCTAssertEqual(request?.mimeType, "image/jpeg")
    }

    func test_incoming_fromAConversationPhoto_isFiledInImages_underItsName() throws {
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg",
                                       suggestedFileName: "vacances.jpg", attachmentId: "p1", mimeType: "image/jpeg")
        let incoming = KernelIncoming.fromConversation(Data([0xFF, 0xD8]), request: request, fileExtension: "jpg", at: Date())
        XCTAssertEqual(incoming.category, .image)
        XCTAssertEqual(incoming.name, "vacances.jpg")
        XCTAssertEqual(incoming.mimeType, "image/jpeg")
        XCTAssertEqual(incoming.source, "conversation")
    }

    func test_incoming_withoutName_orMime_deducesThemFromTheFile() {
        let request = MediaSaveRequest(kind: .document, origin: .transmitted, remoteURLString: "https://x/f.pdf")
        let incoming = KernelIncoming.fromConversation(Data([0x25]), request: request, fileExtension: "pdf", at: Date())
        XCTAssertEqual(incoming.mimeType, "application/pdf")
        XCTAssertEqual(incoming.category, .document)
        XCTAssertTrue(incoming.name.hasSuffix(".pdf"))
    }

    // MARK: - Le coordinateur : même portillon, même résolveur qu'« Enregistrer »

    func test_keepInKernel_sealedGate_preparesNothing() async {
        let resolver = StubKeepResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .sealed, resolver: resolver)
        await coordinator.keepInKernel(MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg", attachmentId: "p1"))
        XCTAssertNil(coordinator.kernelIncoming)
        XCTAssertEqual(resolver.calls, 0)
    }

    func test_keepInKernel_openGate_preparesTheIncomingFromTheResolvedFile() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("keep-\(UUID().uuidString).jpg")
        try Data([0xFF, 0xD8, 0xFF]).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let resolver = StubKeepResolver()
        resolver.result = .success(file)
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        await coordinator.keepInKernel(MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg",
                                                        attachmentId: "p1", mimeType: "image/jpeg"))
        let incoming = try XCTUnwrap(coordinator.kernelIncoming)
        XCTAssertEqual(incoming.data, Data([0xFF, 0xD8, 0xFF]))
        XCTAssertEqual(incoming.category, .image)
    }

    func test_keepInKernel_unreachableFile_saysTheFailure() async {
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: StubKeepResolver())
        await coordinator.keepInKernel(MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg", attachmentId: "p1"))
        XCTAssertNil(coordinator.kernelIncoming)
        guard case .failed = coordinator.lastOutcome else { return XCTFail("l'échec se dit, il n'est jamais avalé") }
    }

    // MARK: - Câblage : l'hôte rend l'action, rien n'est inerte

    func test_overlayHost_wiresKeepInKernel() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let host = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Views/ConversationView+OverlayMenu.swift"), encoding: .utf8)
        let piece = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Views/ConversationView+LongPressMenu.swift"), encoding: .utf8)
        XCTAssertTrue(host.contains("onKeepInKernel:"))
        XCTAssertTrue(piece.contains("case .keepInKernel:"))
    }

    /// Le « ⋯ » du plein écran d'une conversation l'offre sous « Enregistrer »,
    /// derrière le même portillon de sortie.
    func test_galleryMoreMenu_offersKeepInKernel() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let menu = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Views/ConversationMediaGalleryView+Menu.swift"), encoding: .utf8)
        XCTAssertTrue(menu.contains("keepCurrentInKernel()"))
        XCTAssertTrue(menu.contains("KernelEntryAvailability.offersKeep()"))
    }
}
