import XCTest
import UIKit
import GRDB
import MeeshySDK
import MeeshyUI
@testable import Meeshy

private final class StubKeepResolver: MediaSaveSourceResolving, @unchecked Sendable {
    var result: Result<URL, Error> = .failure(MediaSaveError.sourceUnavailable)
    private(set) var calls = 0
    private(set) var requests: [MediaSaveRequest] = []

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        calls += 1
        requests.append(request)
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
        XCTAssertTrue(KernelEntryAvailability.isShown(.served, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.served, hasClient: false))
        XCTAssertFalse(KernelEntryAvailability.isShown(.unknown, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.absent, hasClient: true))
    }

    // MARK: - Un invité n'a pas de Kernel : le MÊME prédicat sur les trois chemins

    private func servedMemory() -> GatewayCapabilityMemory {
        let suite = "KernelKeepTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let memory = GatewayCapabilityMemory(defaults: defaults)
        memory.observe(.kernel, origin: "https://gate.staging.meeshy.me", status: 200, body: Data())
        return memory
    }

    /// Le verdict « servi » est gardé par origine, sans expiration : un appareil
    /// qui a ouvert le Kernel sous un compte puis rejoint une conversation en
    /// invité le relit encore. Le compte, lui, n'est plus là.
    func test_offersKeep_guestNeverKeeps_evenOnAServerKnownToServeTheKernel() {
        let memory = servedMemory()
        XCTAssertTrue(KernelEntryAvailability.offersKeep(isRegistered: true, memory: memory,
                                                         origin: "https://gate.staging.meeshy.me", hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.offersKeep(isRegistered: false, memory: memory,
                                                          origin: "https://gate.staging.meeshy.me", hasClient: true))
    }

    func test_registeredAccount_isAnAccountThatIsNotAnonymous() {
        XCTAssertFalse(KernelEntryAvailability.isRegisteredAccount(nil))
        XCTAssertTrue(KernelEntryAvailability.isRegisteredAccount(MeeshyUser(id: "u1", username: "inscrit")))
        XCTAssertFalse(KernelEntryAvailability.isRegisteredAccount(MeeshyUser(id: "u2", username: "invite", isAnonymous: true)))
    }

    private func viewer(guest: Bool) -> ConversationMenuAuthority {
        ConversationMenuAuthority(
            viewer: ConversationViewerAuthority(id: "6a0ad86a6e21a483b4443d01", participantId: guest ? "6a0ad86a6e21a483b4443d0f" : nil,
                                                hasAccount: !guest, isAnonymous: guest, platformRoleRaw: guest ? nil : "USER",
                                                conversationRoleRaw: "member", isActiveMember: true, canSendMessages: true,
                                                isDeclaredMinor: false),
            conversation: MessageActionPolicy.Conversation(type: "group", encryptionMode: nil))
    }

    func test_longPress_guest_offersNoKeep_evenWhenTheKernelIsAvailable() {
        let facts = MessageMenuFacts(offersKernel: true)
        let guest = MessageMenuContext.make(message: message([photo()]), facts: facts, authority: viewer(guest: true), now: Date())
        let member = MessageMenuContext.make(message: message([photo()]), facts: facts, authority: viewer(guest: false), now: Date())
        XCTAssertFalse(MessageActionResolver.primaryActions(guest).contains(.keepInKernel))
        XCTAssertTrue(MessageActionResolver.primaryActions(member).contains(.keepInKernel))
    }

    func test_galleryEntry_guest_offersNoKeep_evenWhenTheKernelIsAvailable() {
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg", attachmentId: "p1")
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: photo(), isRegistered: false, kernelAvailable: true))
        XCTAssertTrue(KernelKeepMenuEntry.offers(request: request, attachment: photo(), isRegistered: true, kernelAvailable: true))
    }

    func test_postKeep_guest_offersNoKeep_evenWhenTheKernelIsAvailable() {
        let open = MediaSaveCoordinator(exitGate: .open)
        XCTAssertNil(PostSaveAction.keepInKernelAction(for: imagePost(), coordinator: open, isRegistered: false, kernelAvailable: true, keepsLinks: true))
    }

    /// Un hôte muet n'offre rien : le contexte par défaut est celui d'un invité.
    func test_galleryContext_byDefault_isNobodysKernel() {
        XCTAssertFalse(KernelKeepContext().isRegistered)
        XCTAssertEqual(KernelKeepContext.publication(isRegistered: true), KernelKeepContext(isRegistered: true, source: .publication))
    }

    /// Les hôtes du plein écran DISENT qui regarde, à l'intérieur de leur cover ;
    /// la conversation le lit à son autorité, qui connaît la session invitée.
    func test_galleryHosts_declareWhoIsLooking() throws {
        let entry = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelKeepSheet.swift"))
        XCTAssertTrue(entry.contains("keep.offers(request, attachment"))
        let conversation = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView+MediaGallery.swift"))
        XCTAssertTrue(conversation.contains(".environment(\\.kernelKeep, KernelKeepContext(isRegistered: authority.viewer.isRegistered, source: .conversation))"))
        let social = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/SocialMediaGalleryPresentation.swift"))
        XCTAssertTrue(social.contains(".environment(\\.kernelKeep, .publication())"))
        let comment = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/CommentMediaView.swift"))
        XCTAssertTrue(comment.contains("fullscreenViewer.environment(\\.kernelKeep, .publication())"))
    }

    // MARK: - G6 : ce qui part vers la feuille

    func test_keepRequest_carriesTheMimeTypeOfThePiece() {
        let request = MessageExitTransport.saveRequest(for: message([photo()]))
        XCTAssertEqual(request?.mimeType, "image/jpeg")
    }

    func test_incoming_fromAConversationPhoto_isFiledInImages_underItsName() throws {
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg",
                                       suggestedFileName: "vacances.jpg", attachmentId: "p1", mimeType: "image/jpeg")
        let incoming = KernelIncoming.fromConversation(Data([0xFF, 0xD8]), request: request, fileExtension: "jpg", source: .conversation, at: Date())
        XCTAssertEqual(incoming.category, .image)
        XCTAssertEqual(incoming.name, "vacances.jpg")
        XCTAssertEqual(incoming.mimeType, "image/jpeg")
        XCTAssertEqual(incoming.source, "conversation")
    }

    func test_incoming_withoutName_orMime_deducesThemFromTheFile() {
        let request = MediaSaveRequest(kind: .document, origin: .transmitted, remoteURLString: "https://x/f.pdf")
        let incoming = KernelIncoming.fromConversation(Data([0x25]), request: request, fileExtension: "pdf", source: .conversation, at: Date())
        XCTAssertEqual(incoming.mimeType, "application/pdf")
        XCTAssertEqual(incoming.category, .document)
        XCTAssertTrue(incoming.name.hasSuffix(".pdf"))
        XCTAssertTrue(incoming.name.hasPrefix(KernelIncomingName.documentWord), "reçu \(incoming.name)")
    }

    /// Une URL de publication sans extension, sans type MIME : la nature du
    /// média décide de la catégorie, jamais « Documents » par défaut.
    func test_incoming_withoutMimeNorExtension_isFiledByTheKindOfMedia() {
        let video = MediaSaveRequest(kind: .video, origin: .composed, remoteURLString: "https://cdn.meeshy.test/reel")
        let image = MediaSaveRequest(kind: .image, origin: .composed, remoteURLString: "https://cdn.meeshy.test/photo")
        XCTAssertEqual(KernelIncoming.fromConversation(Data([0]), request: video, fileExtension: "", source: .publication, at: Date()).category, .video)
        XCTAssertEqual(KernelIncoming.fromConversation(Data([0]), request: image, fileExtension: "", source: .publication, at: Date()).category, .image)
    }

    /// Le manifeste se SCELLE : un type MIME faux s'y grave pour toujours, et le
    /// lecteur, qui aiguille sur lui, dirait « Aperçu indisponible ». Les octets
    /// le disent d'abord, la nature du média ensuite.
    func test_incoming_withoutMimeNorExtension_deducesTheTypeFromTheBytes_thenNamesItByIt() {
        let ftyp = Data([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D])
        let v = KernelIncoming.fromConversation(ftyp, request: MediaSaveRequest(kind: .video, origin: .composed, remoteURLString: "https://cdn.meeshy.test/reel"),
                                                fileExtension: "", source: .publication, at: Date())
        XCTAssertTrue(v.mimeType.hasPrefix("video/"), "reçu \(v.mimeType)")
        XCTAssertTrue(v.name.hasPrefix(KernelIncomingName.videoWord), "reçu \(v.name)")
        XCTAssertEqual(v.category, .video)
    }

    func test_incoming_photoWithoutMimeNorExtension_isAJpeg_withAThumbnail() throws {
        let jpeg = try XCTUnwrap(UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { ctx in
            UIColor.red.setFill(); ctx.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }.jpegData(compressionQuality: 0.8))
        let i = KernelIncoming.fromConversation(jpeg, request: MediaSaveRequest(kind: .image, origin: .composed, remoteURLString: "https://cdn.meeshy.test/photo"),
                                                fileExtension: "", source: .publication, at: Date())
        XCTAssertEqual(i.mimeType, "image/jpeg")
        XCTAssertNotNil(i.thumbnail)
        XCTAssertTrue(i.name.hasPrefix(KernelIncomingName.photoWord))
        XCTAssertTrue(i.name.hasSuffix(".jpg") || i.name.hasSuffix(".jpeg"), "reçu \(i.name)")
    }

    func test_incoming_unrecognisedBytes_fallBackOnTheKindOfMedia() {
        let bytes = Data([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
        let mime = { (kind: AttachmentKind) in
            KernelIncoming.fromConversation(bytes, request: MediaSaveRequest(kind: kind, origin: .composed, remoteURLString: "https://x/y"),
                                            fileExtension: "", source: .publication, at: Date()).mimeType
        }
        XCTAssertEqual(mime(.video), "video/mp4")
        XCTAssertEqual(mime(.image), "image/jpeg")
        XCTAssertEqual(mime(.audio), "audio/mp4")
        XCTAssertEqual(mime(.document), "application/octet-stream")
    }

    func test_libraryItem_namesEachKindByItsOwnWord_neverAPhotoForADocument() {
        let at = Date(timeIntervalSince1970: 0)
        XCTAssertTrue(KernelIncomingName.libraryItem(mimeType: "application/pdf", fileExtension: "pdf", at: at, taken: []).hasPrefix(KernelIncomingName.documentWord))
        XCTAssertTrue(KernelIncomingName.libraryItem(mimeType: "audio/mp4", fileExtension: "m4a", at: at, taken: []).hasPrefix(KernelIncomingName.audioWord))
        XCTAssertTrue(KernelIncomingName.libraryItem(mimeType: "image/heic", fileExtension: "heic", at: at, taken: []).hasPrefix(KernelIncomingName.photoWord))
        XCTAssertNotEqual(KernelIncomingName.documentWord, KernelIncomingName.photoWord)
        XCTAssertNotEqual(KernelIncomingName.audioWord, KernelIncomingName.photoWord)
    }

    // MARK: - La source est DÉCLARÉE par l'appelant, et la note la suit

    func test_incoming_carriesTheSourceItsCallerDeclares_notTheOriginOfTheBrand() {
        let composed = MediaSaveRequest(kind: .image, origin: .composed, remoteURLString: "https://x/s.jpg")
        XCTAssertEqual(KernelIncoming.fromConversation(Data([0]), request: composed, fileExtension: "jpg", source: .conversation, at: Date()).source,
                       "conversation", "une scène composée gardée depuis une conversation reste une pièce de conversation")
    }

    // MARK: - Le coordinateur : même portillon, même résolveur qu'« Enregistrer »

    func test_keepInKernel_sealedGate_preparesNothing() async {
        let resolver = StubKeepResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .sealed, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg", attachmentId: "p1"),
                                       source: .conversation)
        XCTAssertNil(coordinator.kernelIncoming)
        XCTAssertEqual(resolver.calls, 0)
    }

    func test_keepInKernel_openGate_preparesTheIncomingFromTheResolvedFile() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("keep-\(UUID().uuidString).jpg")
        try Data([0xFF, 0xD8, 0xFF]).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let resolver = StubKeepResolver()
        resolver.result = .success(file)
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg",
                                                        attachmentId: "p1", mimeType: "image/jpeg"), source: .conversation)
        let incoming = try XCTUnwrap(coordinator.kernelIncoming)
        XCTAssertEqual(incoming.data, Data([0xFF, 0xD8, 0xFF]))
        XCTAssertEqual(incoming.category, .image)
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path), "un fichier du cache n'est jamais supprimé")
    }

    /// Le temporaire que le résolveur a posé lui-même (document, repli du cache)
    /// ne reste pas en clair dans `tmp` une fois le média remis au coffre.
    func test_keepInKernel_removesTheResolverTemporaryOnceRead() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("media-save-dl-\(UUID().uuidString).pdf")
        try Data([0x25, 0x50]).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let resolver = StubKeepResolver()
        resolver.result = .success(file)
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(MediaSaveRequest(kind: .pdf, origin: .transmitted, remoteURLString: "https://x/f.pdf"), source: .conversation)
        XCTAssertEqual(coordinator.kernelIncoming?.data, Data([0x25, 0x50]))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    /// Plus grand que ce que la passerelle accepte : refusé AVANT d'être lu, et dit.
    func test_keepInKernel_fileBeyondTheKernelCeiling_isRefusedBeforeBeingRead() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("keep-huge-\(UUID().uuidString).mov")
        XCTAssertTrue(FileManager.default.createFile(atPath: file.path, contents: nil))
        defer { try? FileManager.default.removeItem(at: file) }
        let handle = try FileHandle(forWritingTo: file)
        try handle.truncate(atOffset: UInt64(KernelCrypto.maxPlainSize + 1))
        try handle.close()
        let resolver = StubKeepResolver()
        resolver.result = .success(file)
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(MediaSaveRequest(kind: .video, origin: .composed, remoteURLString: "https://x/r.mov"), source: .publication)
        XCTAssertNil(coordinator.kernelIncoming)
        XCTAssertEqual(coordinator.lastOutcome, .failed(KernelKeepCopy.tooLarge))
    }

    /// #26551 — la pièce d'un message, choisie seule ou faute de pouvoir garder le message entier, part en le disant. Un
    /// autre média n'en dit rien.
    func test_keepInKernel_aPieceOfAMessage_isKnownToGoWithoutIt() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("keep-\(UUID().uuidString).jpg")
        try Data([0xFF, 0xD8, 0xFF]).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let resolver = StubKeepResolver()
        resolver.result = .success(file)
        let sent = message([photo()]), conversation = try thread()
        let request = try XCTUnwrap(MessageExitTransport.saveRequest(for: sent))
        let older = KernelKeptVaultTests.availability()
        let ways: [(String, Bool, @MainActor (MediaSaveCoordinator) async -> Void)] = [
            ("la pièce choisie", true, { MessageExitTransport.keepInKernel(sent, piece: "p1", through: $0) }),
            ("le message, sur un serveur qui ne le garde pas entier", true, {
                MessageExitTransport.keepInKernel(sent, in: conversation, through: $0, availability: older)
            }),
            ("le plein écran", true, { await KernelKeepContext(isRegistered: true, source: .conversation).keep(request, through: $0) }),
            ("des médias de l'espace Meeshy", false, { await $0.keepInKernel([request], source: .conversation) }),
            ("un fichier du téléphone", false, { await $0.keepInKernel(localFiles: [KernelLocalFile(url: file, name: "plage.jpg", mimeType: "image/jpeg")]) }),
        ]
        for (way, goesAlone, goIn) in ways {
            let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })

            await goIn(coordinator)
            for _ in 0..<60 where coordinator.kernelBatch == nil { try await Task.sleep(for: .milliseconds(50)) }

            XCTAssertEqual(coordinator.kernelBatch?.items.map(\.isPieceOnly), [goesAlone], way)
        }
    }

    private func thread() throws -> ConversationViewModel {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        return ConversationViewModel(
            conversationId: "c1", authManager: MockAuthManager(), messageService: MockMessageService(),
            conversationService: MockConversationService(), reactionService: MockReactionService(), reportService: MockReportService(),
            messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(
                persistence: MessagePersistenceActor(dbWriter: pool), encryptedEra: ConversationEncryptedEra(memory: EndToEndRegimeMemory(defaults: nil))
            )
        )
    }

    func test_keepInKernel_unreachableFile_saysTheFailure() async {
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: StubKeepResolver(), keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg", attachmentId: "p1"),
                                       source: .conversation)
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
        XCTAssertTrue(KernelKeepMenuEntry.offers(request: request, attachment: photo(), isRegistered: true, kernelAvailable: true))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: photo(isViewOnce: true), isRegistered: true, kernelAvailable: true))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: photo(isBlurred: true), isRegistered: true, kernelAvailable: true))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: photo(), isRegistered: true, kernelAvailable: false))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: nil, attachment: photo(), isRegistered: true, kernelAvailable: true))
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

    // MARK: - G4 : l'ordre des menus, « Ajouter au Kernel » JUSTE après « Sauvegarder »

    private func source(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    /// `first` < `second` < `third` dans `text`, chacun cherché après le précédent.
    private func assertInOrder(_ marks: [String], in text: String, _ what: String,
                               file: StaticString = #filePath, line: UInt = #line) throws {
        var cursor = text.startIndex
        for mark in marks {
            let found = try XCTUnwrap(text.range(of: mark, range: cursor..<text.endIndex),
                                      "\(what) : « \(mark) » attendu après « \(marks.first ?? "") »", file: file, line: line)
            cursor = found.upperBound
        }
    }

    func test_sharedSaveItems_putKeepBetweenSaveAndImager() throws {
        try assertInOrder(["Button(action: save)", "KernelKeepMenuButton(action: keepInKernel)", "ImagerMenuButton(action: imager)"],
                          in: try source("Meeshy/Features/Export/PostSaveMenuItems.swift"), "PostSaveMenuItems")
    }

    func test_reelCard_offersKeepRightAfterSave_insideTheOnlineBlock() throws {
        try assertInOrder(["if !PendingPublicationMarker.isPending(postId: post.id) {", "\"feed.reel.save_media\"",
                           "KernelKeepMenuButton(action: PostSaveAction.keepInKernelAction(for: post"],
                          in: try source("Meeshy/Features/Main/Views/ReelFeedCard.swift"), "ReelFeedCard")
    }

    /// Le lecteur plein écran des réels n'offrait pas le Kernel, seule sa carte dans le fil le faisait.
    func test_reelPlayer_offersKeepRightAfterSave() throws {
        try assertInOrder(["struct ReelMoreOptionsMenu", "\"feed.reel.save_media\"", "KernelKeepMenuButton(action: onKeepInKernel)", "\"feed.post.pin\""],
                          in: try source("Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift"), "ReelMoreOptionsMenu")
        XCTAssertTrue(try source("Meeshy/Features/Main/Views/ReelsPlayerView.swift")
            .contains("onKeepInKernel: PostSaveAction.keepInKernelAction(for: reel, coordinator: mediaSaveCoordinator)"))
    }

    func test_feedCard_passesKeepToTheSharedSaveItems() throws {
        try assertInOrder(["let keepInKernel = PostSaveAction.keepInKernelAction(for: post, coordinator: saveCoordinator)",
                           "PostSaveMenuItems(", "save:", "keepInKernel: keepInKernel",
                           "KernelKeepMenuButton(action: keepInKernel)", "PublicationViewersMenuButton"],
                          in: try source("Meeshy/Features/Main/Views/FeedPostCard+Header.swift"), "FeedPostCard+Header")
    }

    func test_postDetail_offersKeepOnlyOutsideAPendingPublication() throws {
        try assertInOrder(["if PendingPublicationMarker.isPending(postId: postId) {", "} else {",
                           "PostSaveAction.keepInKernelAction(for: $0, coordinator: mediaSaveCoordinator)", "PostSaveMenuItems(",
                           "keepInKernel: keepInKernel", "KernelKeepMenuButton(action: keepInKernel)"],
                          in: try source("Meeshy/Features/Main/Views/PostDetailView.swift"), "PostDetailView")
        try assertInOrder(["keepInKernel: post.flatMap { PostSaveAction.keepInKernelAction(for: $0, coordinator: coordinator) }"],
                          in: try source("Meeshy/Features/Export/PostSaveMenuItems.swift"), "PostSaveMenuItems.init(post:)")
    }

    /// Le ⋯ d'une carte de « Mes stories » ne l'offrait pas, seul le lecteur de la même story le faisait.
    func test_myStories_offerKeepRightAfterSave_andMountTheKeepSheet() throws {
        try assertInOrder(["\"story.mine.save\"", "KernelKeepMenuButton(action: actions.keepInKernel)", "\"story.viewer.action.send\""],
                          in: try source("Meeshy/Features/Stories/Views/MyStoryActionMenu.swift"), "MyStoryActionMenu")
        try assertInOrder([".mediaSaveFlow(kernelKeep, accentColor:", "keepInKernel: PostSaveAction.keepInKernelAction(for: KernelPublicationMark(story"],
                          in: try source("Meeshy/Features/Stories/Views/MyStoriesView.swift"), "MyStoriesView")
    }

    // MARK: - G3 : la rangée du plein écran d'un vocal

    private func voice(isViewOnce: Bool = false, isBlurred: Bool = false) -> MessageAttachment {
        MessageAttachment(id: "a1", messageId: "m1", fileName: "vocal.m4a", mimeType: "audio/mp4",
                          fileUrl: "https://staging.meeshy.me/vocal.m4a",
                          isViewOnce: isViewOnce, isBlurred: isBlurred)
    }

    /// Seul le fichier son part au Kernel : la piste ORIGINALE de la pièce,
    /// avec son nom et son type, rien d'autre.
    func test_audioFullscreenKeep_keepsTheOriginalSoundOfTheAttachment() {
        let request = AudioFullscreenKernelKeep.request(for: voice())
        XCTAssertEqual(request.kind, .audio)
        XCTAssertEqual(request.remoteURLString, "https://staging.meeshy.me/vocal.m4a")
        XCTAssertEqual(request.mimeType, "audio/mp4")
        XCTAssertEqual(request.attachmentId, "a1")
        XCTAssertEqual(request.suggestedFileName, "vocal.m4a")
    }

    /// La page garde la pièce elle-même : ni la langue écoutée ni une piste
    /// traduite n'entrent dans la requête (la loi n'a même pas de quoi les recevoir).
    func test_audioFullscreenPage_keepsTheAttachment_neverTheLanguageListenedTo() throws {
        let page = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/AudioFullscreenPage.swift"))
        XCTAssertTrue(page.contains("kernelKeep.keep(AudioFullscreenKernelKeep.request(for: attachment).from(item.authorName, at: item.createdAt)"))
        XCTAssertTrue(page.contains("through: saveCoordinator)"))
        let rules = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/AudioFullscreenRules.swift"))
        let law = try XCTUnwrap(rules.range(of: "enum AudioFullscreenKernelKeep").map { String(rules[$0.lowerBound...]) })
        XCTAssertFalse(law.contains("listening"))
        XCTAssertFalse(law.contains("translatedAudios"))
        XCTAssertFalse(law.contains("AudioFullscreenSource"))
    }

    func test_audioFullscreenKeep_offersOnlyAClearSound_toAnAccount_whenTheKernelIsAvailable() {
        let account = KernelKeepContext(isRegistered: true, source: .conversation)
        XCTAssertTrue(AudioFullscreenKernelKeep.offers(voice(), context: account, kernelAvailable: true))
        XCTAssertFalse(AudioFullscreenKernelKeep.offers(voice(isViewOnce: true), context: account, kernelAvailable: true))
        XCTAssertFalse(AudioFullscreenKernelKeep.offers(voice(isBlurred: true), context: account, kernelAvailable: true))
        XCTAssertFalse(AudioFullscreenKernelKeep.offers(voice(), context: account, kernelAvailable: false))
        XCTAssertFalse(AudioFullscreenKernelKeep.offers(voice(), context: KernelKeepContext(), kernelAvailable: true))
    }

    /// La rangée existe dès que « Kernel » est offert, même sans Réagir ni
    /// Répondre ; l'hôte de la conversation dit qui écoute.
    func test_audioFullscreen_railCarriesKernel_andTheConversationHostSaysWhoListens() throws {
        let page = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/AudioFullscreenPage.swift"))
        XCTAssertTrue(page.contains("if showsActionRail"))
        XCTAssertFalse(page.contains("if !offer.isEmpty"))
        XCTAssertTrue(page.contains("AudioFullscreenKernelKeep.offers(attachment, context: kernelKeep"))
        let host = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView+AudioFullscreen.swift"))
        XCTAssertTrue(host.contains(".environment(\\.kernelKeep, KernelKeepContext(isRegistered: authority.viewer.isRegistered, source: .conversation))"))
    }

    /// #22963 — « Télécharger » suit la porte de sortie et la protection du son.
    func test_audioFullscreenSave_isOfferedOnlyForAClearSoundThatMayLeave() {
        XCTAssertTrue(AudioFullscreenSave.offers(voice(), mayLeave: true))
        XCTAssertFalse(AudioFullscreenSave.offers(voice(), mayLeave: false))
        XCTAssertFalse(AudioFullscreenSave.offers(voice(isViewOnce: true), mayLeave: true))
        XCTAssertFalse(AudioFullscreenSave.offers(voice(isBlurred: true), mayLeave: true))
    }

    /// Un seul chemin : la rangée, avant « Kernel » (loi des actions d'un média) ;
    /// la feuille de destinations et celle du Kernel tiennent à la rangée.
    func test_audioFullscreen_downloadLeavesTheHeader_forTheRail() throws {
        let page = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/AudioFullscreenPage.swift"))
        XCTAssertEqual(page.components(separatedBy: "{ downloadButton }").count - 1, 1)
        try assertInOrder(["private var topBar: some View", "private func hero(", "FullscreenActionRail { actionButtons }", ".mediaSaveFlow(saveCoordinator)", "save: offersSave,",
                           "case .save:", "ContentExitGated(contentId: attachment.id) { downloadButton }"],
                          in: page, "AudioFullscreenPage")
        let rail = MediaPieceActionLaw.actions(.init(react: true, reply: true, save: true, keepInKernel: true, postIt: true),
                                               isProtected: false)
        XCTAssertEqual(rail, [.react, .reply, .save, .keepInKernel, .postIt])
    }

    // MARK: - G5 : une image de la Galerie du panneau

    /// La photo de la photothèque part en octets d'origine, rangée par son
    /// type, sous la source « photothèque ».
    func test_galleryKeep_photoBytes_areFiledInImages_andTheOriginalStaysInThePhotoLibrary() async throws {
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10])
        await coordinator.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "A1", payload: .imageData(jpeg))], for: KernelKeptVaultTests.account)
        let incoming = try XCTUnwrap(coordinator.kernelIncoming)
        XCTAssertEqual(incoming.category, .image)
        XCTAssertEqual(incoming.mimeType, "image/jpeg")
        XCTAssertEqual(incoming.data, jpeg)
        XCTAssertEqual(incoming.source, KernelKeepSource.gallery.rawValue)
    }

    /// Une vidéo de la Galerie se range dans Vidéos, et la copie temporaire que
    /// PhotoKit a posée ne reste pas en clair dans `tmp`.
    func test_galleryKeep_video_isFiledInVideos_andItsTemporaryCopyIsRemoved() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("recent_\(UUID().uuidString).mov")
        try Data([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74]).write(to: file)
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "V1", payload: .video(file))], for: KernelKeptVaultTests.account)
        XCTAssertEqual(coordinator.kernelIncoming?.category, .video)
        XCTAssertEqual(coordinator.kernelIncoming?.mimeType, "video/quicktime")
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    /// Plusieurs médias de la sélection partent ensemble, dans l'ordre choisi.
    func test_galleryKeep_selection_handsEveryPickToOneSheet_inTheOrderPicked() async {
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A])
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0])
        await coordinator.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "A", payload: .imageData(png)),
                                                       RecentMediaAsset(assetId: "B", payload: .imageData(jpeg))], for: KernelKeptVaultTests.account)
        XCTAssertEqual(coordinator.kernelBatch?.items.map(\.mimeType), ["image/png", "image/jpeg"])
    }

    /// L'appui long d'une tuile offre « Ajouter au Kernel » sous la rangée
    /// Ajouter · Sélectionner · Éditer, et la barre de sélection porte
    /// « Kernel » — chacun absent sans Kernel, par la loi d'« Ajouter au Kernel ».
    func test_galleryTile_andSelectionBar_offerKernel_onlyWhenTheKernelIsOffered() throws {
        let cell = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/RecentMediaCell.swift"))
        try assertInOrder(["ControlGroup { contextActionButtons }", "if let onKeepInKernel"], in: cell, "RecentMediaCell")
        let strip = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/RecentMediaStrip.swift"))
        XCTAssertTrue(strip.contains("KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered)"))
        XCTAssertTrue(strip.contains("onKeepInKernel: offersKernel ? { keepInKernel([asset], from: .tile) } : nil"))
        XCTAssertTrue(strip.contains("if offersKernel {"))
        XCTAssertTrue(strip.contains("if kernel { RecentMediaKernelKeepPort(pending: $kernelPending, presence: $kernelPresence) }"))
        XCTAssertTrue(cell.contains(".mediaSaveFlow(coordinator)"))
    }

    // MARK: - G5 : ce que « Ajouter au Kernel » laisse de la sélection

    private func picking(_ ids: [String]) -> RecentMediaSelection {
        var selection = RecentMediaSelection()
        selection.activate()
        ids.forEach { selection.toggle($0) }
        return selection
    }

    /// En feuille, la sélection est le mode même de la grille : garder une
    /// tuile au Kernel ne perd aucun choix, et le toucher suivant choisit encore.
    func test_kernelKeepExit_fromATile_inTheSheet_keepsEveryPickAndStillSelects() {
        let exit = RecentMediaKernelKeepExit.after(origin: .tile, confirmsWithHostVerb: true, succeeded: true)
        var selection = exit.applied(to: picking(["A", "B", "C"]))
        XCTAssertEqual(selection.ids, ["A", "B", "C"])
        XCTAssertTrue(selection.isActive)
        XCTAssertTrue(selection.toggle("D"))
        XCTAssertEqual(selection.ids, ["A", "B", "C", "D"])
    }

    /// Sous la barre, l'appui long sur une AUTRE tuile n'efface pas une sélection en cours.
    func test_kernelKeepExit_fromATile_inline_keepsASelectionInProgress() {
        let exit = RecentMediaKernelKeepExit.after(origin: .tile, confirmsWithHostVerb: false, succeeded: true)
        XCTAssertEqual(exit, .keep)
        XCTAssertEqual(exit.applied(to: picking(["A", "B"])).ids, ["A", "B"])
    }

    /// La barre de sélection referme la sélection seulement quand tout est parti à la feuille.
    func test_kernelKeepExit_fromTheSelectionBar_closesTheSelectionOnlyOnSuccess() {
        let done = RecentMediaKernelKeepExit.after(origin: .selectionBar, confirmsWithHostVerb: false, succeeded: true)
        XCTAssertEqual(done, .exit)
        XCTAssertFalse(done.applied(to: picking(["A", "B"])).isActive)
        XCTAssertTrue(done.applied(to: picking(["A", "B"])).ids.isEmpty)
        let failed = RecentMediaKernelKeepExit.after(origin: .selectionBar, confirmsWithHostVerb: false, succeeded: false)
        XCTAssertEqual(failed, .keep)
        XCTAssertEqual(failed.applied(to: picking(["A", "B"])).ids, ["A", "B"])
    }

    /// Le verbe de l'hôte tient la sélection : rien ne la quitte, quelle que soit l'origine.
    func test_kernelKeepExit_withTheHostVerb_neverLeavesTheSelection() {
        for origin in [RecentMediaKernelKeepExit.Origin.tile, .selectionBar] {
            for succeeded in [true, false] {
                XCTAssertEqual(RecentMediaKernelKeepExit.after(origin: origin, confirmsWithHostVerb: true, succeeded: succeeded), .keep)
            }
        }
    }

    /// Le strip applique lui-même la loi de sortie : la sélection devient ce
    /// que `applied(to:)` rend, et aucune sortie inconditionnelle ne la court-circuite.
    func test_strip_keepInKernel_appliesTheExitLaw_andNeverLeavesTheSelectionUnconditionally() throws {
        let strip = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/RecentMediaStrip.swift"))
        let start = try XCTUnwrap(strip.range(of: "private func keepInKernel("))
        let end = try XCTUnwrap(strip.range(of: "private func edit(", range: start.upperBound..<strip.endIndex))
        let body = String(strip[start.lowerBound..<end.lowerBound])
        XCTAssertTrue(body.contains("RecentMediaKernelKeepExit.after(origin: origin, confirmsWithHostVerb: confirmsWithHostVerb,"))
        XCTAssertTrue(body.contains("session.selection = exit.applied(to: session.selection)"),
                      "la sélection vit dans la session de la Galerie (#25154)")
        XCTAssertFalse(body.contains("exitSelection()"))
        XCTAssertFalse(body.contains("selection.clear()"))
        XCTAssertTrue(body.contains("RecentMediaKernelKeepDelivery.after("))
        XCTAssertTrue(body.contains("kernelPresence.portIsShown"))
    }

    /// Présentée depuis une hiérarchie qui impose le sombre (la feuille du
    /// panneau sur la scène), la feuille G6 héritait d'un texte clair sur un
    /// fond de présentation clair : « Ton code Kernel » était illisible. Elle
    /// prend le schéma RENDU par son hôte, comme la bibliothèque de sons.
    func test_kernelKeepSheet_takesTheSchemeRenderedByItsHost() throws {
        let flow = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/MediaSaveFlowHost.swift"))
        let sheet = try XCTUnwrap(flow.range(of: ".sheet(item: $coordinator.kernelBatch)"))
        let presented = String(flow[sheet.upperBound...].prefix(300))
        XCTAssertTrue(presented.contains("KernelKeepSheet(batch: batch,"))
        XCTAssertTrue(presented.contains(".preferredColorScheme(colorScheme)"))
    }

    // MARK: - G5 : ce que deviennent les médias résolus

    /// Le strip a disparu : personne ne prendra les médias, leurs copies
    /// s'effacent, et rien ne parle sur un écran quitté — ni en réussite, ni en échec.
    func test_kernelKeepDelivery_whenTheStripIsGone_discardsSilently_onSuccessAndOnFailure() {
        XCTAssertEqual(RecentMediaKernelKeepDelivery.after(resolved: 2, requested: 2, stripShown: false, portShown: true), .discard)
        XCTAssertEqual(RecentMediaKernelKeepDelivery.after(resolved: 1, requested: 2, stripShown: false, portShown: true), .discard)
        XCTAssertEqual(RecentMediaKernelKeepDelivery.after(resolved: 0, requested: 2, stripShown: false, portShown: false), .discard)
    }

    /// Le Kernel n'est plus offert quand la résolution aboutit (capacités
    /// rafraîchies, déconnexion) : la feuille n'est plus montée, rien n'attend dans `pending`.
    func test_kernelKeepDelivery_whenTheKernelIsWithdrawnMidResolution_discardsTheCopies() {
        XCTAssertEqual(RecentMediaKernelKeepDelivery.after(resolved: 3, requested: 3, stripShown: true, portShown: false), .discard)
    }

    /// Le strip est encore là et une partie n'a pas pu être lue : tout s'efface
    /// (tous ou aucun) et l'utilisateur apprend combien manquent.
    func test_kernelKeepDelivery_onPartialResolution_withTheStripShown_announcesTheMissing() {
        XCTAssertEqual(RecentMediaKernelKeepDelivery.after(resolved: 1, requested: 3, stripShown: true, portShown: true),
                       .discardAndAnnounce(missing: 2))
    }

    func test_kernelKeepDelivery_allResolved_withTheSheetMounted_handsThemToTheSheet() {
        XCTAssertEqual(RecentMediaKernelKeepDelivery.after(resolved: 3, requested: 3, stripShown: true, portShown: true), .hand)
    }

    /// La feuille dit elle-même au strip qu'elle est montée.
    func test_kernelKeepPort_reportsItsPresence() throws {
        let cell = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/RecentMediaCell.swift"))
        XCTAssertTrue(cell.contains("presence.portIsShown = true"))
        XCTAssertTrue(cell.contains("presence.portIsShown = false"))
    }

    /// Une feuille déjà ouverte refuse le second lot : la copie temporaire de
    /// sa vidéo ne reste pas en clair dans `tmp` pour autant.
    func test_galleryKeep_refusedWhileASheetIsOpen_stillRemovesTheVideoCopy() async throws {
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "A", payload: .imageData(Data([0xFF, 0xD8, 0xFF, 0xE0])))], for: KernelKeptVaultTests.account)
        XCTAssertNotNil(coordinator.kernelBatch)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("recent_\(UUID().uuidString).mov")
        try Data([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70]).write(to: file)
        await coordinator.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "V", payload: .video(file))], for: KernelKeptVaultTests.account)
        XCTAssertEqual(coordinator.kernelBatch?.items.count, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    /// Des médias résolus que personne ne prendra (strip refermé, résolution
    /// incomplète) : leurs copies vidéo s'effacent, les octets d'une photo n'ont rien à effacer.
    func test_galleryAssets_discardingTemporaryCopies_removesOnlyVideoFiles() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("recent_\(UUID().uuidString).mov")
        try Data([0x00]).write(to: file)
        RecentMediaAsset.discardTemporaryCopies([RecentMediaAsset(assetId: "A", payload: .imageData(Data([0xFF]))),
                                                 RecentMediaAsset(assetId: "V", payload: .video(file))])
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }
}

/// #23117 — « Ajouter au Kernel » à l'appui long, partout où un média ou un fichier se montre : Galerie, onglet
/// Meeshy (fichiers déjà passés, médias et documents des conversations, scènes publication · réel · story) et
/// chaque pièce en attente de la zone (donc ce que rendent l'app Fichiers et la photothèque). La catégorie se
/// déduit du type, sans question : image, son, document, vidéo.
@MainActor
final class KernelKeepEverywhereTests: XCTestCase {

    func test_aLocalFile_isFiledByItsType() {
        let at = Date(timeIntervalSince1970: 1_000)
        let cases: [(String, String?, KernelCategory)] = [
            ("photo.jpg", "image/jpeg", .image),
            ("note.m4a", "audio/mp4", .audio),
            ("contrat.pdf", "application/pdf", .document),
            ("clip.mp4", "video/mp4", .video),
            ("chanson.mp3", nil, .audio),
            ("film.mov", nil, .video),
        ]
        for (name, mime, category) in cases {
            let file = KernelLocalFile(url: URL(fileURLWithPath: "/tmp/\(name)"), name: name, mimeType: mime)
            let incoming = KernelIncoming.fromLocalFile(Data([0, 1, 2]), file: file, at: at)
            XCTAssertEqual(incoming.category, category, name)
            XCTAssertEqual(incoming.name, name, "le nom d'origine est gardé")
            XCTAssertEqual(incoming.source, KernelKeepSource.files.rawValue)
        }
    }

    func test_aLocalFile_withoutTypeNorExtension_saysItsTypeByItsBytes() {
        let pdf = Data("%PDF-1.7".utf8)
        let file = KernelLocalFile(url: URL(fileURLWithPath: "/tmp/sans-extension"), name: "sans-extension", mimeType: nil)
        let incoming = KernelIncoming.fromLocalFile(pdf, file: file, at: Date())
        XCTAssertEqual(incoming.mimeType, "application/pdf")
        XCTAssertEqual(incoming.category, .document)
    }

    /// Un type générique (`application/octet-stream`, vide) ne dit rien : l'extension, puis les octets, tranchent.
    /// Sans cela, une photo servie sans type précis se rangeait dans Documents.
    func test_aLocalFile_withAGenericType_isFiledByItsExtensionThenItsBytes() {
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0])
        let named = KernelLocalFile(url: URL(fileURLWithPath: "/tmp/photo.jpg"), name: "photo.jpg",
                                    mimeType: "application/octet-stream")
        XCTAssertEqual(KernelIncoming.fromLocalFile(jpeg, file: named, at: Date()).category, .image)
        let bare = KernelLocalFile(url: URL(fileURLWithPath: "/tmp/sans-extension"), name: "sans-extension", mimeType: "")
        let incoming = KernelIncoming.fromLocalFile(jpeg, file: bare, at: Date())
        XCTAssertEqual(incoming.mimeType, "image/jpeg")
        XCTAssertEqual(incoming.category, .image)
    }

    /// Une pièce de la zone d'une conversation suit l'autorité du FIL, comme le menu d'un message : entré en
    /// invité, on n'y garde rien dans le Kernel, même si l'appareil porte un compte. Ni lieu, ni pièce sans fichier.
    func test_aPendingPiece_offersTheKernel_onlyToARegisteredViewerOfTheThread_withAFile() {
        let file = URL(fileURLWithPath: "/tmp/photo.jpg")
        XCTAssertTrue(KernelPendingKeep.offers(type: .image, file: file, viewerIsRegistered: true, kernelAvailable: true))
        XCTAssertFalse(KernelPendingKeep.offers(type: .image, file: file, viewerIsRegistered: false, kernelAvailable: true),
                       "un invité du fil n'a pas de Kernel")
        XCTAssertFalse(KernelPendingKeep.offers(type: .image, file: file, viewerIsRegistered: true, kernelAvailable: false))
        XCTAssertFalse(KernelPendingKeep.offers(type: .image, file: nil, viewerIsRegistered: true, kernelAvailable: true))
        XCTAssertFalse(KernelPendingKeep.offers(type: .location, file: file, viewerIsRegistered: true, kernelAvailable: true))
    }

    /// D'une publication, le Kernel garde le lien : sa pièce jointe ne s'y copie pas (#26059).
    func test_aPieceTakenFromAPublication_isNeverCopiedToTheKernel() {
        var state = ConversationComposerState()
        let url = URL(fileURLWithPath: "/tmp/x.jpg")
        func piece(_ key: String?) -> String {
            state.appendFilePiece(ImportedFileCopy(tempURL: url, fileName: "x.jpg", mimeType: "image/jpeg", fileSize: 1, sourceKey: key))
        }
        let scene = piece("scene.a"), sent = piece("attachment.b"), mine = piece(nil)

        let kept = [scene, sent, mine].map {
            KernelPendingKeep.file(type: .image, at: url, originalName: "x.jpg", mimeType: nil, viewerIsRegistered: true,
                                   kernelAvailable: true, isFromPublication: state.isFromPublication($0)) != nil
        }

        XCTAssertEqual(kept, [false, true, true])
    }

    /// La pièce gardée porte son nom d'origine, sinon celui de son fichier ; rien n'est rendu quand l'offre est absente.
    func test_aPendingPiece_isKeptUnderItsOriginalName_elseItsFileName() {
        let url = URL(fileURLWithPath: "/tmp/IMG_0001.jpg")
        XCTAssertEqual(KernelPendingKeep.file(type: .image, at: url, originalName: "vacances.jpg", mimeType: "image/jpeg",
                                              viewerIsRegistered: true, kernelAvailable: true),
                       KernelLocalFile(url: url, name: "vacances.jpg", mimeType: "image/jpeg"))
        XCTAssertEqual(KernelPendingKeep.file(type: .image, at: url, originalName: "", mimeType: nil,
                                              viewerIsRegistered: true, kernelAvailable: true)?.name, "IMG_0001.jpg")
        XCTAssertNil(KernelPendingKeep.file(type: .image, at: url, originalName: "a.jpg", mimeType: nil,
                                            viewerIsRegistered: false, kernelAvailable: true))
        XCTAssertNil(KernelPendingKeep.file(type: .location, at: url, originalName: "a.jpg", mimeType: nil,
                                            viewerIsRegistered: true, kernelAvailable: true))
    }

    func test_coordinator_keepsPendingPieces_inOneSheet_filedByType() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let image = folder.appendingPathComponent("photo.jpg")
        let pdf = folder.appendingPathComponent("contrat.pdf")
        try Data([0xFF, 0xD8, 0xFF, 0xE0]).write(to: image)
        try Data("%PDF-1.7".utf8).write(to: pdf)
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })

        await coordinator.keepInKernel(localFiles: [
            KernelLocalFile(url: image, name: "photo.jpg", mimeType: "image/jpeg"),
            KernelLocalFile(url: pdf, name: "contrat.pdf", mimeType: nil),
        ])

        let batch = try XCTUnwrap(coordinator.kernelBatch, "la feuille G6 s'ouvre")
        XCTAssertEqual(batch.items.map(\.category), [.image, .document])
        XCTAssertTrue(FileManager.default.fileExists(atPath: image.path), "une pièce en attente reste dans la zone")
    }

    /// Un partage venu d'une autre app (#26192) : ses fichiers sous leur nom d'origine, puis son lien en document texte.
    func test_coordinator_anIncomingShare_opensTheSheetOnItsFilesThenItsText() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).pdf")
        try Data("%PDF-1.7".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let link = "https://www.meeshy.me/blog"

        await coordinator.keepInKernel(shared: ShareIncoming(
            media: [ShareIncomingMedia(id: "s/0.pdf", mimeType: "application/pdf", bytes: 8, fileURL: file, originalName: "contrat.pdf")],
            text: link), for: KernelKeptVaultTests.account)

        let items = try XCTUnwrap(coordinator.kernelBatch).items
        XCTAssertEqual(items.map(\.name), ["contrat.pdf", "meeshy.me blog.txt"])
        XCTAssertEqual(items.map(\.mimeType), ["application/pdf", "text/plain"])
        XCTAssertEqual(items.last?.data, Data(link.utf8))
    }

    func test_aSharedText_isNamedByItsFirstLine() {
        XCTAssertEqual(KernelIncomingName.text("\n  Liste de courses\nlait"), "Liste de courses.txt")
        XCTAssertEqual(KernelIncomingName.text("https://www.meeshy.me/blog/un?x=1"), "meeshy.me blog un x=1.txt")
        XCTAssertEqual(KernelIncomingName.text(String(repeating: "a", count: 80)), String(repeating: "a", count: 48) + ".txt")
        XCTAssertNil(KernelIncomingName.text("///"))
        XCTAssertNil(KernelIncomingName.text(" \n "))
    }

    func test_coordinator_aFetchedCopy_isKept_thenItsTemporaryIsErased() async throws {
        let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString)-son.m4a")
        try Data([1, 2, 3]).write(to: temporary)
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })

        await coordinator.keepInKernel(fetching: { KernelLocalFile(url: temporary, name: "son.m4a", mimeType: "audio/mp4") }, piece: "a1")

        XCTAssertEqual(coordinator.kernelBatch?.items.map(\.category), [.audio])
        XCTAssertFalse(FileManager.default.fileExists(atPath: temporary.path), "la copie téléchargée ne reste pas en clair")
    }

    func test_coordinator_aFetchThatFails_opensNothing_andSaysIt() async {
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(fetching: { nil }, piece: "a1")
        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertNotNil(coordinator.lastOutcome)
    }

    func test_coordinator_withAClosedGate_keepsNothing() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).jpg")
        try Data([0xFF, 0xD8, 0xFF]).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let coordinator = MediaSaveCoordinator()
        await coordinator.keepInKernel(localFiles: [KernelLocalFile(url: file, name: "a.jpg", mimeType: "image/jpeg")])
        XCTAssertNil(coordinator.kernelBatch)
    }

    /// Chaque surface qui montre un média ou un fichier porte l'appui long « Ajouter au Kernel ».
    func test_everySurfaceShowingAMediaOrAFile_offersAddToKernelOnLongPress() throws {
        let surfaces: [(String, String)] = [
            ("Features/Main/Components/RecentMediaStrip.swift", "keepInKernel("),
            ("Features/Kernel/SourcesScenes.swift", "KernelKeepMenuButton {"),
            ("Features/Kernel/SourcesConversations.swift", "KernelKeepMenuButton("),
            ("Features/Main/Components/ComposerFilesPage.swift", "KernelKeepMenuButton("),
            ("Features/Main/Views/ConversationPendingAttachmentTile.swift", "KernelKeepMenuButton(action: onKeepInKernel)"),
            ("Features/Main/Views/ConversationView+ComposerAttachments.swift", "onKeepInKernel:"),
            ("Features/Main/Views/Bubble/BubbleAttachmentView.swift", "KernelKeepableDocument("),
            ("Features/Main/Components/MediaHub/ConversationMediaHubView.swift", "KernelKeepableDocument("),
        ]
        for (path, marker) in surfaces {
            let source = try String(contentsOf: Self.app.appendingPathComponent(path), encoding: .utf8)
            XCTAssertTrue(source.contains(marker), "\(path) n'offre pas « Ajouter au Kernel »")
        }
    }

    /// #23088 — chaque écran d'une conversation ou d'une publication, et le compositeur, donnent leur couleur à la feuille du code.
    func test_hostSurfaces_giveTheirColourToTheCode() throws {
        let surfaces = [
            ("Features/Main/Views/ConversationLayers/ConversationBodyPresentations.swift", ".environment(\\.composerPanelTint, Color(hex: accentColor))"),
            ("Features/Main/Views/ConversationMediaGalleryView+Menu.swift", ".mediaSaveFlow(saveCoordinator).environment(\\.composerPanelTint, Color(hex: accentColor))"),
            ("Features/Main/Views/AudioFullscreenPage+Actions.swift", ".mediaSaveFlow(saveCoordinator).environment(\\.composerPanelTint, accent)"),
            ("Features/Kernel/KernelKeepSheet.swift", ".mediaSaveFlow(coordinator).environment(\\.composerPanelTint, Color(hex: sheet.accentColor))"),
            ("Features/Composer/MeeshyComposerHost+Pickers.swift", "accentColor: ComposerAddPanelSeed.accentColor(of: selectedFormat"),
            ("Features/Main/Views/FeedPostCard.swift", ".mediaSaveFlow(mediaSaveCoordinator, accentColor: accentColor)"),
            ("Features/Main/Views/ReelFeedCard.swift", ".mediaSaveFlow(mediaSaveCoordinator, accentColor: accentHex)"),
            ("Features/Main/Views/PostDetailView+Presentations.swift", ".mediaSaveFlow(mediaSaveCoordinator, accentColor: accentColor)"),
            ("Features/Main/Views/ReelsPlayerView.swift", ".mediaSaveFlow(mediaSaveCoordinator, accentColor: currentReel?.authorColor)"),
            ("Features/Stories/Views/StoryViewerSheets.swift", ".mediaSaveFlow(kernelKeep, accentColor: currentGroup?.avatarColor)"),
        ]
        for (path, marker) in surfaces {
            let source = try String(contentsOf: Self.app.appendingPathComponent(path), encoding: .utf8)
            XCTAssertTrue(source.contains(marker), "\(path) laisse la marque au code")
        }
    }

    /// #22602 — la fiche plein écran d'un document offre « Ajouter au Kernel », sous le verdict du « ⋯ ».
    func test_documentFullSheet_keepsWhatTheMenuKeeps_withItsAuthorAndDate() {
        let sentAt = Date(timeIntervalSince1970: 1_796_000_000)
        func kept(isBlurred: Bool = false, isRegistered: Bool = true, served: Bool = true, fileUrl: String = "https://staging.meeshy.me/note.pdf") -> MediaSaveRequest? {
            let document = MessageAttachment(id: "d1", messageId: "m1", fileName: "note.pdf", mimeType: "application/pdf", fileUrl: fileUrl, isBlurred: isBlurred)
            return KernelKeepableDocument(sheet: DocumentFullSheet(attachment: document, docType: .detect(from: document), accentColor: "6366F1"),
                                          provenance: KernelProvenance(author: "Awa", date: sentAt),
                                          context: KernelKeepContext(isRegistered: isRegistered), kernelAvailable: served).request
        }
        XCTAssertEqual(kept()?.attachmentId, "d1")
        XCTAssertEqual(kept()?.provenance, KernelProvenance(author: "Awa", date: sentAt))
        XCTAssertNil(kept(isBlurred: true), "une pièce protégée ne se garde pas")
        XCTAssertNil(kept(isRegistered: false), "un invité n'a pas de Kernel")
        XCTAssertNil(kept(served: false))
        XCTAssertNil(kept(fileUrl: ""), "rien à copier")
    }

    /// Une scène se garde quel que soit son genre : publication, réel, story passent par la même porte.
    func test_scenes_everyKind_reachesTheSameKeep() throws {
        let scenes = try String(contentsOf: Self.app.appendingPathComponent("Features/Kernel/SourcesScenes.swift"), encoding: .utf8)
        let menu = try XCTUnwrap(scenes.range(of: "private func kernelMenu(for media: KernelService.SceneMedia)"))
        let rest = scenes[menu.lowerBound...]
        let end = try XCTUnwrap(rest.range(of: "\n    }\n"))
        let body = String(rest[..<end.lowerBound])
        XCTAssertTrue(body.contains("KernelKeepMenuButton"))
        XCTAssertFalse(body.contains("kind") || body.contains("Kind"), "aucun genre de scène n'est exclu de « Ajouter au Kernel »")
    }

    private static var app: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
    }
}
