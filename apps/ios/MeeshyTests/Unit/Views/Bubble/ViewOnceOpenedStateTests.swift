import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// **Une vue unique ouverte reste en place, `(1) · Déjà ouvert`, sans jamais se
/// dire supprimée** (#7579, #7619).
///
/// Directive porteur du 2026-09-23 : la vue unique se consomme PAR PERSONNE ;
/// ouverte, la bulle reste dans le fil avec la même puce, fond moins prononcé,
/// et son contenu est purgé. L'appui long ne montre plus rien. Un texte lu sur
/// place passe à « déjà ouvert » dès qu'on le retouche, qu'il sort de l'écran ou
/// qu'on quitte la conversation.
@MainActor
final class ViewOnceOpenedStateTests: XCTestCase {

    private let secret = "SECRET-FIL-VU texte"

    private func viewOnceText(id: String = "vu1", openedAt: Date? = nil, isRevealed: Bool = false, isMe: Bool = false) -> Message {
        var message = Message(
            id: id, conversationId: "c1", senderId: "u2", content: secret,
            senderName: "Demo", isMe: isMe
        )
        message.isViewOnce = true
        message.viewOnceOpenedAt = openedAt
        message.isViewOnceRevealed = isRevealed
        return message
    }

    private func content(for message: Message) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil,
                      currentUserId: "me", timeString: "16:48")
    }

    // MARK: - Le modèle commun aux cinq modes

    func test_bubbleContent_openedByMe_isOpenedChipWithoutContent() {
        let opened = content(for: viewOnceText(openedAt: Date()))

        XCTAssertEqual(opened.kind, .viewOnceOpened)
        XCTAssertEqual(opened.viewOnceChipState, .opened)
        XCTAssertNil(opened.text, "le contenu d'une vue unique ouverte ne revient jamais")
    }

    func test_bubbleContent_openedByTheAuthor_isOpenedToo() {
        XCTAssertEqual(content(for: viewOnceText(openedAt: Date(), isMe: true)).kind, .viewOnceOpened)
    }

    func test_bubbleContent_openedTakesPrecedenceOverAStaleReveal() {
        XCTAssertEqual(content(for: viewOnceText(openedAt: Date(), isRevealed: true)).kind, .viewOnceOpened,
                       "la cellule passe du texte à « déjà ouvert » sans repasser par « touchez pour afficher »")
    }

    func test_bubbleContent_revealedText_isRetouchable() {
        XCTAssertTrue(content(for: viewOnceText(isRevealed: true)).isViewOnceRevealed)
        XCTAssertFalse(content(for: viewOnceText()).isViewOnceRevealed)
    }

    func test_accessibilityLabel_opened_saysAlreadyOpenedNeverDeleted() {
        let label = MessageAccessibilityLabelComposer.compose(content(for: viewOnceText(openedAt: Date())))

        XCTAssertTrue(label.contains(ViewOnceChip.accessibilityLabel(for: .opened)))
        XCTAssertFalse(label.contains(secret))
        XCTAssertFalse(label.localizedCaseInsensitiveContains("supprim"), "plus jamais « Vu et supprimé »")
    }

    func test_chip_opened_hasALessPronouncedBackground() {
        XCTAssertLessThan(ViewOnceChip.fillOpacity(for: .opened, isDark: false),
                          ViewOnceChip.fillOpacity(for: .sealed, isDark: false))
        XCTAssertLessThan(ViewOnceChip.fillOpacity(for: .opened, isDark: true),
                          ViewOnceChip.fillOpacity(for: .sealed, isDark: true))
    }

    func test_riverContents_opened_showsTheOpenedChipWithoutText() {
        let messages = [viewOnceText(openedAt: Date())]
        let geometry = RiverConversationMapping.resolveGeometry(messages: messages, viewerId: "me")
        let bubbles = RiverConversationMapping.contents(
            geometry: geometry, messages: messages, viewerId: "me",
            text: { $0.content }, time: { _ in "16:48" }
        )

        XCTAssertEqual(bubbles.first?.viewOnceChip, .opened)
        XCTAssertEqual(bubbles.first?.text, "")
    }

    // MARK: - L'appui long ne montre rien

    private func menuContext(isViewOnce: Bool, isMine: Bool = false) -> MessageMenuContext {
        MessageMenuContext(isMine: isMine, canEdit: true, canDelete: true,
            hasText: true, hasMedia: true, hasTimebasedMedia: true,
            isPinned: false, isStarred: false, isEdited: true, hasEditRevisions: true,
            saveableAttachmentCount: 1, canComposeMedia: true,
            isViewOnce: isViewOnce)
    }

    func test_primaryActions_viewOnce_offerNoContentAction() {
        XCTAssertEqual(MessageActionResolver.primaryActions(menuContext(isViewOnce: true)), [.deleteMessage, .more],
                       "ni copie, ni traduction, ni enregistrement, ni composition")
    }

    func test_moreSections_viewOnce_areDeleteAndInfosOnly() {
        XCTAssertEqual(
            MessageActionResolver.moreSections(menuContext(isViewOnce: true, isMine: true)),
            [.actions([.delete]), .info([.views])]
        )
    }

    // MARK: - Le texte lu sur place passe à « déjà ouvert »

    func test_openViewOnce_onARevealedText_closesIt() throws {
        let sut = try makeSUT()
        sut.messages = [viewOnceText()]
        _ = sut.openViewOnce(messageId: "vu1")

        guard case .closed = sut.openViewOnce(messageId: "vu1") else {
            return XCTFail("retoucher un texte révélé le referme")
        }
        XCTAssertNotNil(sut.messages[0].viewOnceOpenedAt, "l'ouverture est gravée avant que la révélation ne tombe")
    }

    func test_openViewOnce_onAnOpenedMessage_opensNothing() throws {
        let sut = try makeSUT()
        sut.messages = [viewOnceText(openedAt: Date())]

        guard case .unavailable = sut.openViewOnce(messageId: "vu1") else {
            return XCTFail("« déjà ouvert » n'a plus de contenu à rouvrir")
        }
    }

    func test_closeViewOnce_onANonRevealedMessage_doesNothing() throws {
        let sut = try makeSUT()
        sut.messages = [viewOnceText()]

        sut.closeViewOnce(messageId: "vu1")

        XCTAssertNil(sut.messages[0].viewOnceOpenedAt, "la sortie d'écran d'une puce scellée ne consomme rien")
    }

    // MARK: - La sortie ne consomme pas ce que l'AUTEUR a révélé

    func test_closeAllRevealedViewOnce_authorsOwnRevealedText_isClosedWithoutConsumption() throws {
        let sut = try makeSUT()
        sut.messages = [viewOnceText(isMe: true)]
        _ = sut.openViewOnce(messageId: "vu1")

        sut.closeAllRevealedViewOnce()

        XCTAssertNil(sut.messages[0].viewOnceOpenedAt, "la sortie ne consomme pas une vue unique révélée par son auteur")
        XCTAssertFalse(sut.messages[0].isViewOnceRevealed, "le texte de l'auteur se referme quand même à la sortie")
    }

    func test_closeAllRevealedViewOnce_recipientsRevealedText_isConsumed() throws {
        let sut = try makeSUT()
        sut.messages = [viewOnceText()]
        _ = sut.openViewOnce(messageId: "vu1")

        sut.closeAllRevealedViewOnce()

        XCTAssertNotNil(sut.messages[0].viewOnceOpenedAt)
    }

    func test_viewOnceConsumableOnExit_excludesTheAuthorsOwnMessages() throws {
        let sut = try makeSUT()
        sut.messages = [viewOnceText(id: "mine", isMe: true), viewOnceText()]

        XCTAssertEqual(sut.viewOnceConsumableOnExit(["mine", "vu1"]), ["vu1"])
    }

    /// #19305 — ouverte ici, la vue unique quitte aussi le cache de fil et le
    /// cache de traductions de 24 h, pas seulement la base.
    func test_markViewOnceOpenedLocally_makesTheCachesForgetItsContent() async throws {
        let engine = MockConversationSyncEngine()
        let sut = try makeSUT(syncEngine: engine)
        sut.messages = [viewOnceText(isRevealed: true)]

        await sut.markViewOnceOpenedLocally(messageId: "vu1")

        XCTAssertEqual(engine.forgetOpenedViewOnceCalls.map(\.conversationId), ["c1"])
        XCTAssertEqual(engine.forgetOpenedViewOnceCalls.map(\.messageId), ["vu1"])
    }

    /// #26656 — une bulle, le Fil ou le carrousel montrent une variante servie, pas l'original : ouverte, la photo ne
    /// laisse sur l'appareil aucune des formes qu'il a pu recevoir.
    func test_markViewOnceOpenedLocally_leavesNoServedFormOfThePhotoOnTheDevice() async throws {
        let address = "https://cdn.test/\(UUID().uuidString)"
        let forms = ["\(address).jpg", "\(address)-thumb.jpg", "\(address)-640.webp", "\(address)-1920.webp"]
        for form in forms { await CacheCoordinator.shared.images.store(Data([1]), for: form) }
        let kept = { forms.filter { CacheCoordinator.imageLocalFileURL(for: $0) != nil } }
        XCTAssertEqual(kept(), forms, "le témoin part d'un appareil qui les a toutes")
        var message = viewOnceText(isRevealed: true)
        message.attachments = [MessageAttachment(
            id: "a1", mimeType: "image/jpeg", fileUrl: forms[0], thumbnailUrl: forms[1],
            imageVariants: [MeeshyImageVariant(width: 640, height: 480, url: forms[2], size: 1),
                            MeeshyImageVariant(width: 1920, height: 1440, url: forms[3], size: 1)]
        )]
        let sut = try makeSUT(syncEngine: MockConversationSyncEngine())
        sut.messages = [message]

        await sut.markViewOnceOpenedLocally(messageId: "vu1")

        for _ in 0..<500 where !kept().isEmpty { try await Task.sleep(for: .milliseconds(2)) }
        XCTAssertEqual(kept(), [])
    }

    private func makeSUT(syncEngine: ConversationSyncEngineProviding = ConversationSyncEngine.shared) throws -> ConversationViewModel {
        let authManager = MockAuthManager()
        authManager.simulateLoggedIn(user: MeeshyUser(id: "me", username: "me", displayName: "Me"))
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        return ConversationViewModel(
            conversationId: "c1",
            unreadCount: 0,
            isDirect: false,
            participantUserId: nil,
            anonymousSession: nil,
            authManager: authManager,
            messageService: MockMessageService(),
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            syncEngine: syncEngine,
            messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(
                persistence: MessagePersistenceActor(dbWriter: pool)
            )
        )
    }
}
