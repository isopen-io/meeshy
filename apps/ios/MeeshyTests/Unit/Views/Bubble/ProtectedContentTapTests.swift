import XCTest
@testable import Meeshy
import MeeshySDK

/// **Que fait un toucher sur un contenu protégé ?** (#8009)
///
/// Demande porteur du 2026-09-26 : « toucher un message flou ou à vue unique en
/// affiche clairement le contenu, et un média caché s'ouvre directement en plein
/// écran ». Jusqu'ici, un média FLOUTÉ se dévoilait dans la bulle (voile
/// temporaire, puis un second toucher pour le plein écran), et une cellule de
/// grille protégée demandait un APPUI LONG — le toucher ne faisait rien.
///
/// Un témoin par ligne du tableau : texte ou média × flouté ou vue unique ×
/// scellé, révélé ou déjà ouvert. Les trois modes (Script, Focal, Bulles)
/// consomment le même `BubbleContent`, donc la même décision.
@MainActor
final class ProtectedContentTapTests: XCTestCase {

    // MARK: - Fabriques

    private func photo(id: String = "p1", messageId: String = "m1",
                       isBlurred: Bool = false, isViewOnce: Bool = false) -> MessageAttachment {
        MessageAttachment(id: id, messageId: messageId, fileName: "p.jpg", mimeType: "image/jpeg",
                          fileUrl: "https://staging.meeshy.me/p.jpg",
                          isViewOnce: isViewOnce, isBlurred: isBlurred)
    }

    private func video(id: String = "v1") -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "v.mp4", mimeType: "video/mp4",
                          fileUrl: "https://staging.meeshy.me/v.mp4")
    }

    private func document() -> MessageAttachment {
        MessageAttachment(id: "d1", messageId: "m1", fileName: "c.pdf", mimeType: "application/pdf",
                          fileUrl: "https://staging.meeshy.me/c.pdf")
    }

    private func message(text: String = "secret", attachments: [MessageAttachment] = [],
                         blurred: Bool = false, viewOnce: Bool = false,
                         isMe: Bool = false, revealed: Bool = false, openedAt: Date? = nil) -> Message {
        var message = Message(id: "m1", conversationId: "c1", senderId: isMe ? "me" : "u2",
                              content: text, attachments: attachments, senderName: "Demo", isMe: isMe)
        message.isBlurred = blurred
        message.isViewOnce = viewOnce
        message.isViewOnceRevealed = revealed
        message.viewOnceOpenedAt = openedAt
        return message
    }

    private func content(_ message: Message) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil,
                      currentUserId: "me", timeString: "10:00")
    }

    // MARK: - Rien de protégé

    func test_resolve_unprotectedText_isNone() {
        XCTAssertEqual(content(message()).protectedTap(), .none)
    }

    func test_resolve_unprotectedPhoto_isNone() {
        XCTAssertEqual(content(message(text: "", attachments: [photo()])).protectedTap(), .none)
    }

    // MARK: - Texte flouté

    func test_resolve_blurredText_revealsInPlace() {
        XCTAssertEqual(content(message(blurred: true)).protectedTap(), .revealInPlace)
    }

    func test_resolve_blurredText_mine_revealsInPlaceToo() {
        XCTAssertEqual(content(message(blurred: true, isMe: true)).protectedTap(), .revealInPlace)
    }

    func test_resolve_blurredTextWithDocument_revealsInPlace() {
        XCTAssertEqual(content(message(attachments: [document()], blurred: true)).protectedTap(), .revealInPlace)
    }

    // MARK: - Média flouté : révélé SUR PLACE (#8389)

    /// Directive porteur du 2026-09-27 : « lorsqu'on touche un message en flou,
    /// cela doit l'AFFICHER et NON le montrer en plein écran ». Le premier
    /// toucher lève le voile dans la bulle ; le plein écran n'arrive qu'au
    /// toucher suivant, sur la case révélée.
    func test_resolve_blurredPhoto_revealsInPlace_neverFullscreen() {
        XCTAssertEqual(content(message(text: "", attachments: [photo()], blurred: true)).protectedTap(), .revealInPlace)
    }

    func test_resolve_blurredPhotoWithCaption_revealsInPlace() {
        XCTAssertEqual(content(message(text: "légende", attachments: [photo()], blurred: true)).protectedTap(), .revealInPlace)
    }

    func test_resolve_blurredVideo_revealsInPlace() {
        XCTAssertEqual(content(message(text: "", attachments: [video()], blurred: true)).protectedTap(), .revealInPlace)
    }

    func test_resolve_blurredPhoto_mine_revealsInPlaceToo() {
        XCTAssertEqual(content(message(text: "", attachments: [photo()], blurred: true, isMe: true)).protectedTap(), .revealInPlace)
    }

    func test_resolve_tappedGridCellOfBlurredMessage_revealsInPlace() {
        let grid = content(message(text: "", attachments: [photo(id: "p1"), photo(id: "p2")], blurred: true))
        XCTAssertEqual(grid.protectedTap(on: photo(id: "p2")), .revealInPlace)
    }

    // MARK: - Cellule de grille qui porte SA protection

    func test_resolve_blurredAttachmentCell_revealsInPlace() {
        XCTAssertEqual(ProtectedContentTap.resolve(cell: photo(isBlurred: true)), .revealInPlace)
    }

    func test_resolve_blurredAttachmentCell_inUnblurredMessage_revealsInPlace() {
        let cell = photo(isBlurred: true)
        XCTAssertEqual(content(message(text: "", attachments: [cell])).protectedTap(on: cell), .revealInPlace)
    }

    func test_resolve_viewOnceAttachmentCell_stillOpensFullscreen() {
        let cell = photo(isViewOnce: true)
        XCTAssertEqual(ProtectedContentTap.resolve(cell: cell), .openFullscreen(cell))
    }

    func test_resolve_unprotectedCell_isNone() {
        XCTAssertEqual(ProtectedContentTap.resolve(cell: photo()), .none)
    }

    // MARK: - Le toucher SUIVANT, une fois révélé (Rivière)

    /// La Rivière ne rend aucun média : une fois le voile levé, c'est le
    /// toucher suivant sur le contenu révélé qui ouvre la première pièce
    /// visuelle — le plein écran reste atteignable, jamais au premier geste.
    func test_afterReveal_withPhotoAfterDocument_opensTheFirstVisual() {
        let first = photo(id: "p1")
        XCTAssertEqual(ProtectedContentTap.afterReveal(media: [document(), first, photo(id: "p2")]), .openFullscreen(first))
    }

    func test_afterReveal_withoutVisual_isNone() {
        XCTAssertEqual(ProtectedContentTap.afterReveal(media: [document()]), .none)
        XCTAssertEqual(ProtectedContentTap.afterReveal(media: []), .none)
    }

    // MARK: - Câblage : aucun plein écran au premier toucher (#8389)

    func test_wiring_noVeilLayerOpensFullscreenAnyMore() throws {
        for path in ["Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout.swift",
                     "Meeshy/Features/Focal/Row/FocalRow.swift",
                     "Meeshy/Features/Focal/Row/FocalProtectedContent.swift",
                     "Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift",
                     "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift"] {
            let source = try AppSourceGuard.text(at: Self.iosRoot.appendingPathComponent(path))
            XCTAssertFalse(source.contains("ProtectedGridCellTapLayer"), "\(path) : la couche qui ouvrait chaque case sous le voile est retirée")
            XCTAssertFalse(source.contains("protectedGridCellBounds"), path)
        }
        let reveal = try body(of: "func revealBlurredContent()",
                              in: "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Reveal.swift")
        XCTAssertFalse(reveal.contains("openProtectedMedia"), "le voile de la bulle lève le flou, il n'ouvre rien : \(reveal)")
        XCTAssertTrue(reveal.contains("blurController.requestReveal"), reveal)
    }

    func test_wiring_blurredGridCell_revealsInPlace_viewOnceCellStillOpens() throws {
        let reveal = try body(of: "private func handleReveal()",
                              in: "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        XCTAssertTrue(reveal.contains("revealedAttachmentIds.insert(attachment.id)"), reveal)
        XCTAssertTrue(reveal.contains("onOpenProtected(media)"), reveal)
    }

    /// #26446 — le voile du message levé, la case floutée d'une bulle l'est aussi : un geste, pas deux.
    /// La loi garde la vue unique voilée (`FocalMediaProtection`, #8537).
    func test_wiring_bubbleGridCell_readsTheMessageReveal() throws {
        let file = "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift"
        let host = try body(of: "fileprivate func makeGridCell(", in: file)
        XCTAssertTrue(host.contains("messageRevealed: blurController.isRevealed"), host)
        let revealed = try body(of: "private var isRevealed: Bool", in: file)
        XCTAssertTrue(revealed.contains("FocalMediaProtection.state(for: attachment"), revealed)
        XCTAssertTrue(revealed.contains("messageRevealed: messageRevealed"), revealed)
        for (blurred, viewOnce, expected) in [(true, false, FocalMediaProtectionState.none), (true, true, .blurred(isViewOnce: true))] {
            XCTAssertEqual(FocalMediaProtection.state(for: photo(id: "p", isBlurred: blurred, isViewOnce: viewOnce),
                                                      isRevealed: false, messageRevealed: true), expected)
        }
    }

    func test_wiring_focalProtectedContent_neverOpensOnTheFirstTap() throws {
        let affordance = try body(of: "private var revealAffordance: some View",
                                  in: "Meeshy/Features/Focal/Row/FocalProtectedContent.swift")
        XCTAssertFalse(affordance.contains("onMediaTap"), affordance)
    }

    func test_wiring_focalBlurredCell_revealsInPlace() throws {
        let cell = try body(of: "struct FocalGridCell: View",
                            in: "Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift")
        XCTAssertTrue(cell.contains("isRevealed: isRevealed"), "l'état de protection lit la révélation de la case")
        XCTAssertTrue(cell.contains("FocalMediaProtection.tap(on: attachment"), cell)
        let law = try body(of: "static func tap(on attachment: MessageAttachment",
                           in: "Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift")
        XCTAssertTrue(law.contains("ProtectedContentTap.resolve(cell: attachment)"), "la décision unique du toucher protégé (#8009)")
        XCTAssertTrue(law.contains("case .revealInPlace"), law)
    }

    func test_wiring_riverVeil_opensTheMediaOnlyAfterReveal() throws {
        let url = Self.iosRoot.appendingPathComponent("Meeshy/Features/River/View/RiverBubbleView.swift")
        let source = try AppSourceGuard.text(at: url)
        XCTAssertTrue(source.contains("tapAfterReveal: content.tapAfterReveal, onMediaTap: onMediaTap"),
                      "la Rivière ouvre le média au toucher SUIVANT la révélation")
    }

    private static var iosRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
    }

    private func body(of anchor: String, in relativePath: String) throws -> String {
        let source = try AppSourceGuard.text(at: Self.iosRoot.appendingPathComponent(relativePath))
        let start = try XCTUnwrap(source.range(of: anchor), "ancre absente : \(anchor)")
        let open = try XCTUnwrap(source[start.upperBound...].firstIndex(of: "{"))
        var depth = 0
        var index = open
        while index < source.endIndex {
            if source[index] == "{" { depth += 1 }
            if source[index] == "}" { depth -= 1; if depth == 0 { break } }
            index = source.index(after: index)
        }
        return String(source[open...index])
    }

    // MARK: - Un flou multi-images s'ouvre sur l'image TOUCHÉE (#8018)

    /// Le voile d'un message flouté à trois images ouvrait le plein écran sur
    /// la PREMIÈRE. Aucun toucher du voile n'ouvre plus de pièce : la bulle et
    /// chacune de ses cases révèlent sur place.
    func test_blurredThreeImageMessage_veilAndEveryCell_neverOpenTheFirstImage() {
        let pieces = [photo(id: "p1"), photo(id: "p2"), photo(id: "p3")]
        let grid = content(message(text: "", attachments: pieces, blurred: true))
        XCTAssertEqual(grid.protectedTap(), .revealInPlace)
        for piece in pieces {
            XCTAssertEqual(grid.protectedTap(on: piece), .revealInPlace, piece.id)
        }
    }

    /// Le voile levé, la case touchée suit le geste ordinaire : c'est ELLE qui
    /// s'ouvre, en Bulles comme en Focal — jamais la première du message.
    func test_revealedBlurredMessage_touchedCellOpensItself_bubblesAndFocal() {
        let second = photo(id: "p2")
        XCTAssertEqual(ProtectedContentTap.resolve(cell: second), .none, "Bulles : la case garde son geste ordinaire")
        let secondBlurred = photo(id: "p2", isBlurred: true)
        XCTAssertEqual(FocalMediaProtection.tap(on: secondBlurred, isRevealed: false, messageRevealed: true),
                       .openFullscreen(reblurs: false), "Focal : la case que le message révèle s'ouvre elle-même")
    }

    func test_wiring_bubbleGridCell_opensTheTouchedPiece() throws {
        let open = try body(of: "private func openFullscreen()",
                            in: "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        XCTAssertTrue(open.contains("fullscreenAttachment = attachment"), open)
        XCTAssertTrue(open.contains("$0.id == attachment.id"), "le carrousel s'ouvre au rang de la case touchée : \(open)")
        XCTAssertNil(open.range(of: #"Attachments(\.first[^I]|\[0\])"#, options: .regularExpression), "jamais la première pièce du message : \(open)")
    }

    // MARK: - Vue unique

    func test_resolve_sealedViewOnceText_opensInPlace() {
        XCTAssertEqual(content(message(viewOnce: true)).protectedTap(), .openViewOnce(fullscreen: false))
    }

    func test_resolve_sealedViewOncePhoto_opensFullscreen() {
        let tap = content(message(text: "", attachments: [photo(isViewOnce: true)])).protectedTap()
        XCTAssertEqual(tap, .openViewOnce(fullscreen: true),
                       "le contenu scellé n'est pas dans le modèle : l'hôte ouvre le plein écran")
    }

    func test_resolve_sealedViewOnceVideo_opensFullscreen() {
        let tap = content(message(text: "", attachments: [video()], viewOnce: true)).protectedTap()
        XCTAssertEqual(tap, .openViewOnce(fullscreen: true))
    }

    func test_resolve_sealedViewOnce_mine_opensToo() {
        XCTAssertEqual(content(message(viewOnce: true, isMe: true)).protectedTap(), .openViewOnce(fullscreen: false))
    }

    func test_resolve_blurredAndViewOnceText_isTheViewOnceThatDecides() {
        XCTAssertEqual(content(message(blurred: true, viewOnce: true)).protectedTap(), .openViewOnce(fullscreen: false))
    }

    func test_resolve_revealedViewOnceText_retouchClosesIt() {
        XCTAssertEqual(content(message(viewOnce: true, revealed: true)).protectedTap(), .closeViewOnce)
    }

    // MARK: - Une vue unique FLOUTÉE ouverte reste floutée (#8567)
    //
    // Décision porteur du 2026-09-29 : « l'ouverture de la vue unique n'enlève
    // pas le flou, sauf si c'est un attachement directement ». Le texte ouvert
    // reste voilé, et le geste du voile est celui du FLOU — il révèle sur
    // place, il ne consomme pas une seconde fois la vue unique.

    func test_resolve_revealedBlurredViewOnceText_tapRevealsTheBlurInPlace() {
        XCTAssertEqual(content(message(blurred: true, viewOnce: true, revealed: true)).protectedTap(), .revealInPlace)
    }

    func test_bubbleContent_revealedBlurredViewOnceText_staysVeiledOverItsText() {
        let opened = content(message(text: "code 4242", blurred: true, viewOnce: true, revealed: true))
        XCTAssertEqual(opened.kind, .standard)
        XCTAssertEqual(opened.text?.raw, "code 4242", "ouverte, la vue unique livre son texte au modèle")
        XCTAssertTrue(opened.requiresVeil, "…mais le flou le garde voilé")
        XCTAssertFalse(opened.veilConsumesViewOnce, "le voile restant est celui du FLOU")
        XCTAssertFalse(opened.viewOnceRetouchIsActive, "toucher le voile ne referme pas la vue unique")
    }

    func test_accessibilityLabel_revealedBlurredViewOnceText_doesNotReadTheText() {
        let label = MessageAccessibilityLabelComposer.compose(
            content(message(text: "code 4242", blurred: true, viewOnce: true, revealed: true)))
        XCTAssertFalse(label.contains("4242"), label)
    }

    func test_veilReveal_revealedBlurredViewOnceText_revealsWithoutConsuming() {
        let opened = content(message(blurred: true, viewOnce: true, revealed: true))
        let controller = BubbleBlurRevealController()
        var consumed = 0

        controller.requestReveal(
            request: .init(messageId: opened.messageId, isViewOnce: opened.veilConsumesViewOnce),
            consumeViewOnce: { _, completion in consumed += 1; completion(true) }
        )

        XCTAssertTrue(controller.isRevealed, "le geste du flou lève le voile sur place")
        XCTAssertEqual(consumed, 0, "la vue unique a déjà été consommée à l'ouverture")
    }

    func test_bubbleContent_revealedViewOnceText_withoutBlur_isRetouchable() {
        let opened = content(message(viewOnce: true, revealed: true))
        XCTAssertFalse(opened.requiresVeil)
        XCTAssertTrue(opened.viewOnceRetouchIsActive)
    }

    func test_veilConsumesViewOnce_blurredOnly_isFalse() {
        XCTAssertFalse(content(message(blurred: true)).veilConsumesViewOnce)
    }

    func test_resolve_openedViewOnce_doesNotReopen() {
        let opened = content(message(viewOnce: true, openedAt: Date())).protectedTap()
        XCTAssertEqual(opened, .alreadyOpened)
    }

    func test_resolve_openedViewOncePhoto_doesNotReopen() {
        let opened = content(message(text: "", attachments: [photo(isViewOnce: true)], openedAt: Date())).protectedTap()
        XCTAssertEqual(opened, .alreadyOpened)
    }

    // MARK: - VoiceOver dit ce que fait le toucher

    func test_accessibilityHint_saysWhatTheTapDoes() {
        XCTAssertNil(ProtectedContentTap.none.accessibilityHint)
        XCTAssertNil(ProtectedContentTap.alreadyOpened.accessibilityHint)
        let hints = [
            ProtectedContentTap.revealInPlace.accessibilityHint,
            ProtectedContentTap.openFullscreen(photo()).accessibilityHint,
            ProtectedContentTap.openViewOnce(fullscreen: false).accessibilityHint,
            ProtectedContentTap.closeViewOnce.accessibilityHint
        ]
        XCTAssertTrue(hints.allSatisfy { ($0?.isEmpty == false) })
        XCTAssertEqual(Set(hints.compactMap { $0 }).count, hints.count, "chaque geste a son propre libellé")
        XCTAssertEqual(ProtectedContentTap.openViewOnce(fullscreen: true).accessibilityHint,
                       ProtectedContentTap.openFullscreen(photo()).accessibilityHint,
                       "une vue unique média dit, elle aussi, qu'elle s'ouvre en plein écran")
    }

    /// Mesuré au simulateur : VoiceOver lisait le texte FLOUTÉ en entier
    /// (« 8009 · texte FLOUTÉ : le code secret est 4242 »). Le libellé dit
    /// désormais qu'il est flouté ; l'indice dit ce que fait le toucher.
    func test_accessibilityLabel_blurredText_doesNotReadTheText() {
        let label = MessageAccessibilityLabelComposer.compose(content(message(text: "code 4242", blurred: true)))
        XCTAssertFalse(label.contains("4242"), label)
        XCTAssertTrue(label.contains("Demo"), "l'expéditeur reste dit : \(label)")
    }

    func test_accessibilityLabel_clearText_stillReadsTheText() {
        let label = MessageAccessibilityLabelComposer.compose(content(message(text: "code 4242")))
        XCTAssertTrue(label.contains("4242"), label)
    }

    func test_accessibilityHint_blurredMedia_saysItShowsInPlace_notFullscreen() {
        let hint = content(message(text: "", attachments: [photo()], blurred: true)).protectedTap().accessibilityHint ?? ""
        XCTAssertEqual(hint, ProtectedContentTap.revealInPlace.accessibilityHint)
        XCTAssertFalse(hint.localizedCaseInsensitiveContains("plein écran"), hint)
    }

    func test_accessibilityHint_fullscreenSaysFullscreen() {
        let hint = ProtectedContentTap.openFullscreen(photo()).accessibilityHint ?? ""
        XCTAssertTrue(hint.localizedCaseInsensitiveContains("plein écran")
                      || hint.localizedCaseInsensitiveContains("full screen"), hint)
    }
}

// MARK: - #9574 — toute surface qui rend un contenu de message passe par le bouclier

/// **Garde de couverture de l'anti-capture** (#9574, #9617). Chaque surface
/// qui rend le contenu d'un message, d'une citation ou d'une pièce protégée le
/// pose dans la couche sécurisée — pour la VUE UNIQUE seulement depuis #9617 :
/// une flamme est annoncée, jamais noircie — et la décision vient d'UNE lecture,
/// `exitOffer.capture`, jamais d'un prédicat réécrit. Une surface qui affiche
/// `Text(<message>.content)` sans bouclier, ni hôte déclaré qui l'enveloppe,
/// fait rougir ce témoin.
final class CaptureShieldCoverageGuardTests: XCTestCase {

    private static let featuresRoot = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()   // .../Bubble
        .deletingLastPathComponent()   // .../Views
        .deletingLastPathComponent()   // .../Unit
        .deletingLastPathComponent()   // .../MeeshyTests
        .deletingLastPathComponent()   // .../apps/ios
        .appendingPathComponent("Meeshy/Features")

    /// Le balayage CLASSE fichier par fichier : il lit le FICHIER, jamais
    /// l'unité d'un type découpé (`AppSourceGuard.text(at:)`). Lue comme son
    /// unité, `ConversationView.swift` emportait les boucliers de chacune de
    /// ses extensions et passait pour une surface de plus (#11411).
    private static func fileOnly(_ url: URL) throws -> String {
        try String(contentsOf: url, encoding: .utf8)
    }

    private func code(_ relative: String) throws -> String {
        let text = try AppSourceGuard.text(at: Self.featuresRoot.appendingPathComponent(relative))
        XCTAssertGreaterThan(text.count, 200, "\(relative) introuvable — ce témoin ne mesurerait rien")
        return AppSourceGuard.stripComments(text).components(separatedBy: .whitespacesAndNewlines).joined()
    }

    /// Les surfaces, et ce que chacune doit porter. Une surface ENREGISTRÉE
    /// auprès du détecteur de capture lit `announcesCapture` (ou sa portée
    /// `surfaceAnnounces: true`) ; toute autre garde le bouclier, FERMÉ par
    /// défaut — annoncé OU noir, jamais capturé en silence (#9617).
    private static let surfaces: [(file: String, shield: String)] = [
        ("Main/Views/ThemedMessageBubble.swift", ".captureShield(content.captureVerdict.shieldsCapture(surfaceAnnounces:announcesCapture))"),
        ("Focal/Row/FocalRow.swift", ".captureShield(content.captureVerdict.shieldsCapture(surfaceAnnounces:announcesCapture))"),
        ("River/View/RiverBubbleView.swift", "messageBox.captureShield(content.capturesBlocked)"),
        ("River/View/RiverBubbleView.swift", ".captureShield(reply.capturesBlocked)"),
        ("Main/Views/Bubble/BubbleQuotedReply.swift", "quotedBody.captureShield(reply.quotedCapture(quotedMessage:nil).shieldsCapture(surfaceAnnounces:announcesCapture))"),
        ("Focal/Row/FocalQuotedReplyView.swift", "quotedBody.captureShield(reference.quotedCapture(quotedMessage:nil).shieldsCapture(surfaceAnnounces:announcesCapture))"),
        ("Main/Views/ConversationView+MediaGallery.swift", ".captureShieldScope(captureScope)"),
        ("Main/Views/ConversationMediaGalleryView+Pages.swift", "pageBody.captureShield(captureScope.shields(attachment.id))"),
        ("Main/Views/ConversationMediaGalleryView+PagesVideo.swift", "pageBody.captureShield(captureScope.shields(attachment.id))"),
        ("Main/Components/MediaHub/ConversationMediaHubView.swift", ".captureShieldScope(MessageExitOffer.captureShieldScope("),
        ("Main/Components/MessageMoreSheet.swift", ".captureShield(message.exitOffer.capture.shieldsCapture())"),
        ("Main/Components/ConversationInfoSheet+Pinned.swift", ".captureShield(msg.exitOffer.capture.shieldsCapture())"),
        ("Main/Views/ThreadView.swift", ".captureShield(parentMessage.exitOffer.capture.shieldsCapture())"),
        ("Share/ShareContentZone.swift", "message.contentExitLaw.capture.shieldsCapture()"),
        ("Main/Views/ConversationView+ComposerBanners.swift", ".captureShield(reply.quotedCapture(quotedMessage:quoted).shieldsCapture())"),
        ("Main/Views/MediaReplyComposerBar.swift", "citationBanner.captureShield(citation.quotedCapture(quotedMessage:nil).shieldsCapture())"),
        ("Main/Views/ConversationPreviewLine.swift", ".captureShield(preview.icon==.ephemeral)"),
        ("Main/Views/ConversationView+ViewOnceExit.swift", ".captureShield(item.isCaptureShielded)"),
    ]

    func test_everyMessageContentSurface_isShielded() throws {
        for surface in Self.surfaces {
            XCTAssertTrue(try code(surface.file).contains(surface.shield),
                          "\(surface.file) : le contenu protégé doit passer par `\(surface.shield)`")
        }
    }

    /// #9621 — le plein écran d'un lieu ouvert depuis la rangée Focal est
    /// présenté par la conversation : il porte le verdict de SON message, lu une
    /// fois, et la conversation le relaie depuis la rangée avec l'identifiant.
    func test_focalPlaceFullscreen_readsItsMessageVerdict() throws {
        XCTAssertTrue(try code("Main/Views/ConversationView+ViewOnceExit.swift")
            .contains("isCaptureShielded=message?.exitOffer.capture.shieldsCapture()??true"))
        XCTAssertTrue(try code("Main/Views/MessageListViewController.swift")
            .contains("focalActions.onTapLocation={placeintapLocationHandler?(place,messageId)}"),
                      "la rangée Focal relaie le message du lieu touché")
        XCTAssertTrue(try code("Main/Views/ConversationView+MessageListLayer.swift")
            .contains("focalFullscreenPlace=actions.focalPlace(place,messageId)"))
        XCTAssertTrue(try code("Main/Views/ConversationView.swift")
            .contains("focalPlace:{makeFocalFullscreenPlace($0,messageId:$1)}"))
    }

    func test_theProjections_readTheExitOfferOnce() throws {
        XCTAssertTrue(try code("Main/Views/Bubble/BubbleContentBuilder.swift")
            .contains("self.captureVerdict=ContentCaptureVisibility.renderedVerdict(for:message)"))
        XCTAssertTrue(try code("River/Core/RiverConversationMapping.swift")
            .contains("capturesBlocked:message.exitOffer.capture.shieldsCapture(),"),
                      "la Rivière ne pose aucun accusé de lecture par bulle : elle n'annonce pas, la flamme y reste noire")
        let message = try code("Main/Models/Message.swift")
        XCTAssertTrue(message.contains("shields:ContentCaptureVisibility.renderedVerdict(for:$0).shieldsCapture(surfaceAnnounces:surfaceAnnounces)"))
        XCTAssertTrue(message.contains(".allExcept(Set(judged.filter{!$0.shields}.flatMap(\\.pieces)).subtracting(shielded))"),
                      "une pièce que deux copies portent reste noire dès que l'une la protège (#26446)")
    }

    // MARK: - #9617 — annoncé OU noir, jamais capturé en silence

    /// Ce qu'un `captureShield(` peut lire : la règle `shieldsCapture`, une
    /// portée ou une projection qui en dérive.
    private static let ruleReadings = [
        "shieldsCapture(", "captureScope", "apturesBlocked", "aptureBlocked", "preview.icon==.ephemeral", "isCaptureShielded",
    ]
    /// Ce qu'il ne lit jamais : un verdict brut décide sans savoir si la
    /// surface annonce — `== .blocked` laissait une flamme en clair sur une
    /// surface muette (la régression de la première passe de #9617).
    private static let rawReadings = ["==.blocked", "!=.blocked", ".announced", "==.free", "!=.free", "isDeclared"]

    func test_everyShield_readsTheAnnouncedOrBlackRule_neverARawVerdict() throws {
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: Self.featuresRoot, includingPropertiesForKeys: nil))
        var offenders: [String] = []
        var shields = 0
        for case let url as URL in enumerator where url.pathExtension == "swift" {
            let relative = url.path.replacingOccurrences(of: Self.featuresRoot.path + "/", with: "")
            let text = AppSourceGuard.stripComments(try Self.fileOnly(url))
                .components(separatedBy: .whitespacesAndNewlines).joined()
            for chunk in text.components(separatedBy: "captureShield(").dropFirst() {
                let argument = Self.balancedArgument(chunk)
                shields += 1
                let readsTheRule = Self.ruleReadings.contains { argument.contains($0) }
                let readsARawVerdict = Self.rawReadings.contains { argument.contains($0) }
                if !readsTheRule || readsARawVerdict { offenders.append("\(relative) : captureShield(\(argument))") }
            }
        }
        XCTAssertGreaterThan(shields, 10, "le témoin ne voit plus les boucliers — il ne mesurerait rien")
        XCTAssertEqual(offenders, [], "un bouclier lit shieldsCapture : annoncé OU noir")
    }

    /// Une surface ne se dit « qui annonce » que si elle est ENREGISTRÉE
    /// auprès du détecteur — sinon sa flamme serait en clair ET muette.
    private static let announcingSurfaces: [(file: String, registrationFile: String, registration: String)] = [
        // Le contrôleur du fil : sa construction des rangées — qui annonce — est sortie dans son extension
        // au découpage de budget (54d5b6871e), et le balayage lit chaque FICHIER. Même surface, même enregistrement.
        ("Main/Views/MessageListViewController+Rows.swift", "Main/Views/MessageListView.swift", "ContentCaptureReporter.shared.register(vc)"),
        ("Main/Views/ConversationView+MediaGallery.swift", "Main/Views/ConversationView+MediaGallery.swift", "ContentCaptureReporter.shared.register(surface)"),
    ]

    func test_onlyRegisteredSurfaces_announce() throws {
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: Self.featuresRoot, includingPropertiesForKeys: nil))
        var announcing: Set<String> = []
        for case let url as URL in enumerator where url.pathExtension == "swift" {
            let relative = url.path.replacingOccurrences(of: Self.featuresRoot.path + "/", with: "")
            let text = AppSourceGuard.stripComments(try Self.fileOnly(url))
                .components(separatedBy: .whitespacesAndNewlines).joined()
                .replacingOccurrences(of: "funcannouncesCaptures()", with: "")
            if text.contains(".announcesCaptures()") || text.contains("surfaceAnnounces:true") {
                announcing.insert(relative)
            }
        }
        XCTAssertEqual(announcing, Set(Self.announcingSurfaces.map(\.file)),
                       "une surface qui annonce doit être enregistrée — et celles-ci seulement")
        for surface in Self.announcingSurfaces {
            XCTAssertTrue(try code(surface.registrationFile).contains(surface.registration),
                          "\(surface.file) annonce sans être enregistrée (\(surface.registration))")
        }
    }

    // MARK: - #9632 — chaque surface, une à une : annoncée OU écrite noire

    /// Les surfaces qui lisent `announcesCapture` (ou la portée du plein écran)
    /// : elles n'annoncent que montées sous une surface ENREGISTRÉE, et restent
    /// noires partout ailleurs (aperçu de l'appui long, feuille « Plus »…).
    private static let announcingReaders: Set<String> = [
        "Main/Views/ThemedMessageBubble.swift", "Focal/Row/FocalRow.swift",
        "Main/Views/Bubble/BubbleQuotedReply.swift", "Focal/Row/FocalQuotedReplyView.swift",
        "Main/Views/ConversationView+MediaGallery.swift", "Main/Views/ConversationMediaGalleryView+Pages.swift",
        "Main/Views/ConversationMediaGalleryView+PagesVideo.swift",
    ]

    /// **Les surfaces qui RESTENT NOIRES, chacune nommée par la décision iOS**
    /// (#9632) : y montrer un contenu n'est pas le LIRE, et poser un accusé de
    /// lecture à l'instant d'une capture ferait de la capture le déclencheur de
    /// la lecture — et du décompte d'une flamme après lecture.
    private static let blackSurfaces: [(file: String, named: String)] = [
        ("River/View/RiverBubbleView.swift", "Rivière"),
        ("Main/Views/ConversationPreviewLine.swift", "Aperçu de ligne"),
        ("Main/Components/MessageMoreSheet.swift", "Feuille « Plus »"),
        ("Main/Components/ConversationInfoSheet+Pinned.swift", "Épinglés"),
        ("Main/Views/ThreadView.swift", "Fil de discussion"),
        ("Share/ShareContentZone.swift", "Aperçu de transfert"),
        ("Main/Views/ConversationView+ComposerBanners.swift", "Réponse en cours"),
        ("Main/Views/MediaReplyComposerBar.swift", "Réponse en cours"),
        ("Main/Components/MediaHub/ConversationMediaHubView.swift", "Hub de médias"),
        ("Main/Views/ConversationView+ViewOnceExit.swift", "Plein écran d'un lieu"),
        ("Main/Components/MessageOverlayMenu.swift", "Aperçu d'appui long"),
        ("Main/Views/StickerSheetView.swift", "Fiche d'un sticker"),
    ]

    private static let decisionFile = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("decisions/2026-10-07-une-capture-d-un-contenu-qui-disparait-s-annonce-au-fil-cote-ios-9617.md")

    /// Tout fichier qui pose un bouclier est CLASSÉ : il lit la surface qui
    /// annonce, ou il est une surface noire écrite. Un bouclier neuf ne peut
    /// pas naître sans dire de quel côté il est.
    func test_everyShieldingSurface_isAnnouncingOrDeclaredBlack() throws {
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: Self.featuresRoot, includingPropertiesForKeys: nil))
        var shielding: Set<String> = []
        for case let url as URL in enumerator where url.pathExtension == "swift" {
            let relative = url.path.replacingOccurrences(of: Self.featuresRoot.path + "/", with: "")
            let text = AppSourceGuard.stripComments(try Self.fileOnly(url))
                .components(separatedBy: .whitespacesAndNewlines).joined()
            let poses = text.replacingOccurrences(of: "funccaptureShield(", with: "")
                .replacingOccurrences(of: "funccaptureShieldScope(", with: "")
            if poses.contains(".captureShield(") || poses.contains(".captureShieldScope(") {
                shielding.insert(relative)
            }
        }
        let classified = Self.announcingReaders.union(Self.blackSurfaces.map(\.file))
        XCTAssertGreaterThan(shielding.count, 10, "le témoin ne voit plus les boucliers")
        XCTAssertEqual(shielding.subtracting(classified), [], "un bouclier non classé : annoncé OU écrit noir (#9632)")
        XCTAssertEqual(classified.subtracting(shielding), [], "une surface classée ne pose plus de bouclier")
    }

    /// Une surface noire n'annonce jamais : elle lit la règle fermée par défaut.
    func test_blackSurfaces_neverAnnounce() throws {
        for surface in Self.blackSurfaces {
            let text = try code(surface.file)
            XCTAssertFalse(text.contains("surfaceAnnounces:"), "\(surface.file) se dit noire et lit l'annonce")
            XCTAssertFalse(text.contains(".announcesCaptures()"), "\(surface.file) se dit noire et annonce")
        }
    }

    /// **La décision est écrite, surface par surface** : le critère de #9632.
    func test_eachBlackSurface_isNamedByTheDecision() throws {
        let decision = try AppSourceGuard.text(at: Self.decisionFile)
        let section = try XCTUnwrap(decision.range(of: "## #9632").map { String(decision[$0.lowerBound...]) },
                                    "la décision iOS doit porter la section #9632")
        for surface in Self.blackSurfaces {
            XCTAssertTrue(section.contains("**\(surface.named)**"), "la décision ne dit pas pourquoi « \(surface.named) » reste noire")
        }
        XCTAssertTrue(section.contains("**Aperçu d'appui long**"))
    }

    /// **L'aperçu de l'appui long est noir, quel que soit son hôte** : le menu
    /// natif (iOS 26) est attaché SOUS la valeur d'annonce du fil, et son
    /// aperçu en hériterait — il la remet à faux, fermé par défaut.
    func test_longPressPreviews_stayBlack() throws {
        XCTAssertTrue(try code("Main/Views/MessageMenuPreviewContainer.swift").contains(".environment(\\.announcesCapture,false)"),
                      "l'aperçu du menu natif ne doit pas hériter de l'annonce du fil")
        XCTAssertFalse(try code("Main/Components/MessageOverlayMenu.swift").contains(".announcesCaptures()"))
    }

    /// Le texte jusqu'à la parenthèse qui ferme `captureShield(` — les appels
    /// imbriqués (`quotedCapture(quotedMessage: nil).shieldsCapture()`) en font partie.
    private static func balancedArgument(_ chunk: String) -> String {
        var depth = 0
        var argument = ""
        for character in chunk {
            if character == ")" && depth == 0 { break }
            if character == "(" { depth += 1 }
            if character == ")" { depth -= 1 }
            argument.append(character)
        }
        return argument
    }

    /// Les fichiers qui affichent le texte brut d'un message, et l'hôte qui
    /// les enveloppe quand ils ne le font pas eux-mêmes.
    private static let wrappedBy: [String: String] = [
        "Main/Views/Bubble/BubbleStandardLayout.swift": "Main/Views/ThemedMessageBubble.swift",
        "Main/Views/Bubble/BubbleStandardLayout+TextBubble.swift": "Main/Views/ThemedMessageBubble.swift",
    ]

    func test_noRawMessageText_escapesTheShield() throws {
        let pattern = try NSRegularExpression(pattern: #"Text\((message|msg|parentMessage)\.content\)"#)
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: Self.featuresRoot, includingPropertiesForKeys: nil))
        var offenders: [String] = []
        for case let url as URL in enumerator where url.pathExtension == "swift" {
            let relative = url.path.replacingOccurrences(of: Self.featuresRoot.path + "/", with: "")
            let text = AppSourceGuard.stripComments(try AppSourceGuard.text(at: url))
            guard pattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil else { continue }
            if text.contains("captureShield(") { continue }
            if let host = Self.wrappedBy[relative], try code(host).contains("captureShield(") { continue }
            offenders.append(relative)
        }
        XCTAssertEqual(offenders, [], "ces surfaces rendent le texte d'un message hors de la couche sécurisée")
    }
}

// MARK: - #9621 — le plein écran d'un lieu garde la loi de sortie de son message

@MainActor
final class FocalFullscreenPlaceTests: XCTestCase {

    private let place = SharedPlace(latitude: 48.8566, longitude: 2.3522)

    private func message(viewOnce: Bool = false, flags: MessageEffectFlags = [], duration: Int? = nil) -> Message {
        var message = Message(id: "m1", conversationId: "c1", senderId: "u2",
                              content: "", attachments: [], senderName: "Demo", isMe: false)
        message.effects.flags = flags
        message.effects.ephemeralDuration = duration
        message.isViewOnce = viewOnce
        return message
    }

    func test_ordinaryMessage_placeIsNotShielded() {
        XCTAssertFalse(FocalFullscreenPlace(place: place, message: message()).isCaptureShielded)
    }

    func test_viewOncePlace_isShielded() {
        XCTAssertTrue(FocalFullscreenPlace(place: place, message: message(viewOnce: true)).isCaptureShielded)
    }

    /// Le plein écran n'est pas enregistré auprès du détecteur de capture : une
    /// flamme y reste NOIRE plutôt que capturée en silence (#9617, #9632).
    func test_flamePlace_onANonAnnouncingSurface_isShielded() {
        XCTAssertTrue(FocalFullscreenPlace(place: place, message: message(flags: .ephemeral, duration: 30)).isCaptureShielded)
        XCTAssertTrue(FocalFullscreenPlace(place: place, message: message(flags: [.ephemeral, .ephemeralAfterRead])).isCaptureShielded)
    }

    /// Fermé par défaut : un lieu dont le message est introuvable reste noir.
    func test_unknownMessage_isShielded() {
        XCTAssertTrue(FocalFullscreenPlace(place: place, message: nil).isCaptureShielded)
    }
}
