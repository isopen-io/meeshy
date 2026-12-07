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
        XCTAssertTrue(menu.contains("KernelKeepMenuEntry(request: currentSaveRequest"))
        XCTAssertTrue(menu.contains("mimeType: attachment.mimeType.isEmpty ? nil : attachment.mimeType"),
                      "la requête du plein écran porte le type MIME : la catégorie se déduit juste")
    }

    func test_galleryEntry_offersOnlyAClearPiece_whenTheKernelIsAvailable() {
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg", attachmentId: "p1")
        XCTAssertTrue(KernelKeepMenuEntry.offers(request: request, attachment: photo(), kernelAvailable: true))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: photo(isViewOnce: true), kernelAvailable: true))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: photo(isBlurred: true), kernelAvailable: true))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: photo(), kernelAvailable: false))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: nil, attachment: photo(), kernelAvailable: true))
    }

    // MARK: - G4 : le « ⋯ » d'une publication

    private func imagePost(type: String = "POST") -> FeedPost {
        let post: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8301","type":"\(type)","content":"","createdAt":"2026-12-07T10:00:00.000Z",
         "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"},
         "media":[{"id":"6aa868a7d5f0ce06898b8302","fileName":"plage.jpg","mimeType":"image/jpeg",
                   "fileUrl":"https://cdn.meeshy.test/plage.jpg","order":0}]}
        """)
        return post.toFeedPost(preferredLanguages: [])
    }

    private func textPost() -> FeedPost {
        let post: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8303","type":"POST","content":"Bonjour","createdAt":"2026-12-07T10:00:00.000Z",
         "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"}}
        """)
        return post.toFeedPost(preferredLanguages: [])
    }

    func test_postKeep_offeredForThePostMedia_whenTheKernelIsAvailable() {
        let coordinator = MediaSaveCoordinator(exitGate: .open)
        XCTAssertNotNil(PostSaveAction.keepInKernelAction(for: imagePost(), coordinator: coordinator, kernelAvailable: true))
        XCTAssertNotNil(PostSaveAction.keepInKernelAction(for: imagePost(type: "REEL"), coordinator: coordinator, kernelAvailable: true))
    }

    func test_postKeep_absentWithoutKernel_withoutMedia_orBehindAClosedGate() {
        let open = MediaSaveCoordinator(exitGate: .open)
        XCTAssertNil(PostSaveAction.keepInKernelAction(for: imagePost(), coordinator: open, kernelAvailable: false))
        XCTAssertNil(PostSaveAction.keepInKernelAction(for: textPost(), coordinator: open, kernelAvailable: true))
        XCTAssertNil(PostSaveAction.keepInKernelAction(for: imagePost(), coordinator: MediaSaveCoordinator(), kernelAvailable: true))
    }

    func test_postKeep_isTaggedAsAPublication_andItsCategoryComesFromTheFile() {
        let request = MediaSaveRequest(kind: .image, origin: .composed, remoteURLString: "https://cdn.meeshy.test/plage.jpg",
                                       suggestedFileName: "plage.jpg")
        let incoming = KernelIncoming.fromConversation(Data([0xFF, 0xD8]), request: request, fileExtension: "jpg", at: Date())
        XCTAssertEqual(incoming.source, "publication")
        XCTAssertEqual(incoming.category, .image)
    }

    func test_postMenus_offerKeepRightAfterSave() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let items = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Export/PostSaveMenuItems.swift"), encoding: .utf8)
        XCTAssertTrue(items.contains("KernelKeepMenuButton(action: keepInKernel)"))
        let reel = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Views/ReelFeedCard.swift"), encoding: .utf8)
        XCTAssertTrue(reel.contains("KernelKeepMenuButton(action: PostSaveAction.keepInKernelAction(for: post"))
        XCTAssertTrue(items.contains("PostSaveAction.keepInKernelAction(for: $0, coordinator: coordinator)"))
        let feed = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Views/FeedPostCard+Header.swift"), encoding: .utf8)
        XCTAssertTrue(feed.contains("keepInKernel: PostSaveAction.keepInKernelAction(for: post, coordinator: saveCoordinator)"))
        let detail = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Views/PostDetailView.swift"), encoding: .utf8)
        XCTAssertTrue(detail.contains("post: displayPost, coordinator: mediaSaveCoordinator"))
    }
}
