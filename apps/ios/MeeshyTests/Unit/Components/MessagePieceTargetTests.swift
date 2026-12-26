import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Chaque pièce d'un message se vise seule** (milestone 165).
///
/// #9906 — « Supprimer le média » effaçait `attachments.first`, quelle que soit
/// la pièce visée. Le témoin vise la TROISIÈME pièce d'un lot : la règle la
/// rend, elle, et jamais sa voisine.
@MainActor
final class MessagePieceTargetTests: XCTestCase {

    // MARK: - Fabriques

    private func photo(_ id: String, width: Int? = 1200, height: Int? = 800,
                       isBlurred: Bool = false, isViewOnce: Bool = false) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "\(id).jpg", mimeType: "image/jpeg",
                          fileUrl: "https://staging.meeshy.me/\(id).jpg",
                          isViewOnce: isViewOnce, isBlurred: isBlurred, width: width, height: height)
    }

    private func video(_ id: String) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "\(id).mp4", mimeType: "video/mp4",
                          fileUrl: "https://staging.meeshy.me/\(id).mp4", width: 1080, height: 1920)
    }

    private func place(_ id: String) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "", mimeType: "application/x-location")
    }

    private func message(_ attachments: [MessageAttachment]) -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "u2", content: "",
                attachments: attachments, senderName: "Demo")
    }

    private var lotOfFive: Message {
        message([photo("p1"), photo("p2"), photo("p3"), video("v4"), photo("p5")])
    }

    // MARK: - #9906 — la pièce supprimée est celle qu'on vise

    func test_deletableMedia_thirdPieceTargeted_returnsTheThirdPiece() {
        XCTAssertEqual(MessagePieceTarget.deletableMedia(in: lotOfFive, targeted: "p3"), "p3")
    }

    func test_deletableMedia_targetedVideoInsideALot_returnsThatVideo() {
        XCTAssertEqual(MessagePieceTarget.deletableMedia(in: lotOfFive, targeted: "v4"), "v4")
    }

    func test_deletableMedia_lotWithoutTarget_designatesNothing() {
        XCTAssertNil(MessagePieceTarget.deletableMedia(in: lotOfFive, targeted: nil),
                     "sans visée, un lot ne désigne aucune pièce — jamais la première par défaut")
    }

    func test_deletableMedia_singlePieceWithoutTarget_designatesIt() {
        XCTAssertEqual(MessagePieceTarget.deletableMedia(in: message([photo("p1")]), targeted: nil), "p1")
    }

    func test_deletableMedia_singlePieceBesideAPlace_designatesThePiece() {
        XCTAssertEqual(MessagePieceTarget.deletableMedia(in: message([place("l1"), photo("p1")]), targeted: nil), "p1")
    }

    func test_deletableMedia_targetFromAnotherMessage_designatesNothing() {
        XCTAssertNil(MessagePieceTarget.deletableMedia(in: lotOfFive, targeted: "ailleurs"),
                     "une visée qui n'appartient pas au message n'atteint rien")
    }

    // MARK: - #9907 — l'aperçu d'UNE pièce

    func test_pieces_areTheTilesOfTheMessage_inOrder_withoutPlaces() {
        let mixed = message([photo("p1"), place("l1"), video("v2"), photo("p3")])
        XCTAssertEqual(MessagePieceTarget.pieces(of: mixed).map(\.id), ["p1", "v2", "p3"])
    }

    // MARK: - Un message qui mêle photo et document

    private func document(_ id: String, name: String = "Billet.pdf", mimeType: String = "application/pdf") -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: name, originalName: name, mimeType: mimeType, fileSize: 180_000,
                          fileUrl: "https://staging.meeshy.me/\(id)")
    }

    func test_pieces_includeDocumentsAndSounds_butNeitherAPlaceNorAContactCard() {
        let mixed = message([photo("p1"), document("d2"), place("l1"),
                             document("c3", name: "Awa.vcf", mimeType: "text/vcard"),
                             document("a4", name: "note.m4a", mimeType: "audio/mp4")])
        XCTAssertEqual(MessagePieceTarget.pieces(of: mixed).map(\.id), ["p1", "d2", "a4"])
        XCTAssertEqual(MessagePieceTarget.piece("d2", in: mixed)?.id, "d2", "le document visé ouvre SON menu, Kernel compris")
        XCTAssertNil(MessagePieceTarget.piece("c3", in: mixed))
    }

    /// La photo seule de sa grille n'est pas seule dans le message quand un document l'accompagne.
    func test_longPress_opensThePiece_onlyWhenTheMessageCarriesSeveral() {
        XCTAssertTrue(MessagePieceTarget.hasSeveralPieces(message([photo("p1"), document("d2")])))
        XCTAssertTrue(MessagePieceTarget.hasSeveralPieces(lotOfFive))
        XCTAssertFalse(MessagePieceTarget.hasSeveralPieces(message([photo("p1")])))
        XCTAssertFalse(MessagePieceTarget.hasSeveralPieces(message([document("d1")])))
        XCTAssertFalse(MessagePieceTarget.hasSeveralPieces(message([photo("p1"), place("l1")])))
    }

    /// Un document et un son n'ont pas de pastille de réaction dans la bulle : la réaction y serait invisible.
    func test_reaction_isOfferedOnlyOnTiles() {
        XCTAssertTrue(MessagePieceTarget.isTile(photo("p1")))
        XCTAssertTrue(MessagePieceTarget.isTile(video("v1")))
        XCTAssertFalse(MessagePieceTarget.isTile(document("d1")))
    }

    func test_document_longPress_opensItsPiece_inBubbleAndFocal() throws {
        let card = try source("Meeshy/Features/Main/Views/Bubble/BubbleAttachmentView.swift")
        XCTAssertTrue(card.contains("MessagePieceLongPress(attachmentId: attachment.id, enabled: !ComposableAttachment.isProtected(attachment), alone: true)"))
        let rows = try source("Meeshy/Features/Main/Views/MessageListViewController.swift")
        XCTAssertTrue(rows.contains(".environment(\\.messageHasSeveralPieces, MessagePieceTarget.hasSeveralPieces(message))"))
    }

    func test_speech_namesTheKindOfEachPiece() {
        let said = [MediaKindLabel.Kind.photo, .video, .file, .audio].map { MediaPieceSpeech.position(kind: $0, index: 1, count: 3) }
        XCTAssertEqual(Set(said).count, 4, "\(said)")
        for sentence in said { XCTAssertTrue(sentence.contains("2") && sentence.contains("3"), sentence) }
        XCTAssertEqual(said[0], MediaPieceSpeech.position(isVideo: false, index: 1, count: 3))
    }

    // MARK: - La carte d'une pièce sans image

    func test_card_ofADocument_saysItsNameAndItsSize() {
        let facts = AttachmentCardFacts(document("d1"))
        XCTAssertEqual(facts.title, "Billet.pdf")
        XCTAssertEqual(facts.symbol, DocumentMediaType.pdf.icon)
        XCTAssertTrue(facts.detail.contains("PDF") && facts.detail.contains("180"), facts.detail)
    }

    func test_card_isNeverEmpty_whateverThePiece() {
        let archive = AttachmentCardFacts(document("z1", name: "photos.zip", mimeType: "application/zip"))
        XCTAssertEqual(archive.title, "photos.zip")
        let nameless = AttachmentCardFacts(document("n1", name: "", mimeType: "application/zip"))
        XCTAssertEqual(nameless.title, MediaKindLabel.name(.file))
        let sound = AttachmentCardFacts(document("a1", name: "note.m4a", mimeType: "audio/mp4"))
        XCTAssertEqual(sound.symbol, "waveform")
        XCTAssertFalse(sound.title.isEmpty)
        let place = AttachmentCardFacts(place("l1"))
        XCTAssertEqual(place.title, MediaKindLabel.name(.location))
    }

    /// La pile de l'aperçu est centrée : la marge du haut vaut aussi en bas, sinon la bande d'émojis passe sous l'encoche.
    func test_overlay_clearsTheSensorHousing_onBothSides() {
        let safe = EdgeInsets(top: 62, leading: 0, bottom: 34, trailing: 0)
        XCTAssertGreaterThanOrEqual(MessagePieceOverlay.clearance(of: safe) / 2, 62)
        XCTAssertGreaterThan(MessagePieceOverlay.clearance(of: EdgeInsets()), 0)
    }

    /// L'appui long d'une pièce en attente montrait une carte blanche pour un son ou une archive.
    func test_stagedTiles_previewEveryKind() throws {
        for path in ["Meeshy/Features/Main/Views/ConversationPendingAttachmentTile.swift", "Meeshy/Features/Main/Views/CommentMediaView.swift"] {
            let tile = try source(path)
            XCTAssertTrue(tile.contains("PendingAttachmentPreview("), path)
            XCTAssertFalse(tile.contains("AttachmentQuickLookPreview("), "\(path) : le choix de l'aperçu vit en un seul site")
        }
    }

    func test_piece_targetedTileOfTheMessage_isFound() {
        XCTAssertEqual(MessagePieceTarget.piece("p3", in: lotOfFive)?.id, "p3")
    }

    func test_piece_withoutTargetOrFromElsewhere_isNil_soThePreviewStaysTheWholeMessage() {
        XCTAssertNil(MessagePieceTarget.piece(nil, in: lotOfFive))
        XCTAssertNil(MessagePieceTarget.piece("ailleurs", in: lotOfFive))
    }

    func test_position_thirdOfSeven_readsThreeSlashSeven() {
        XCTAssertEqual(MessagePieceTarget.position(index: 2, count: 7), "3/7")
    }

    func test_index_thirdPiece_isTwo() {
        XCTAssertEqual(MessagePieceTarget.index(of: "p3", in: lotOfFive), 2)
    }

    func test_neighbour_movesWithinTheMessage_andStopsAtItsEdges() {
        XCTAssertEqual(MessagePieceTarget.neighbour(of: "p3", step: 1, in: lotOfFive), "v4")
        XCTAssertEqual(MessagePieceTarget.neighbour(of: "p3", step: -1, in: lotOfFive), "p2")
        XCTAssertNil(MessagePieceTarget.neighbour(of: "p5", step: 1, in: lotOfFive))
        XCTAssertNil(MessagePieceTarget.neighbour(of: "p1", step: -1, in: lotOfFive))
    }

    func test_fittedSize_portraitPieceInALandscapeStage_keepsItsRatio() {
        let size = MessagePieceTarget.fittedSize(ratio: 9.0 / 16.0, in: CGSize(width: 360, height: 400))
        XCTAssertEqual(size.height, 400, accuracy: 0.001)
        XCTAssertEqual(size.width / size.height, 9.0 / 16.0, accuracy: 0.001, "jamais étirée")
    }

    func test_fittedSize_landscapePiece_fillsTheWidth_andKeepsItsRatio() {
        let size = MessagePieceTarget.fittedSize(ratio: 3.0 / 2.0, in: CGSize(width: 360, height: 400))
        XCTAssertEqual(size.width, 360, accuracy: 0.001)
        XCTAssertEqual(size.height, 240, accuracy: 0.001)
    }

    func test_fittedSize_unknownRatio_isASquare_neverAStretch() {
        let size = MessagePieceTarget.fittedSize(ratio: 0, in: CGSize(width: 360, height: 400))
        XCTAssertEqual(size.width, size.height, accuracy: 0.001)
    }

    func test_isProtected_blurredOrViewOncePiece_orViewOnceMessage() {
        XCTAssertTrue(MessagePieceTarget.isProtected(photo("p1", isBlurred: true), in: lotOfFive))
        XCTAssertTrue(MessagePieceTarget.isProtected(photo("p1", isViewOnce: true), in: lotOfFive))
        var sealed = lotOfFive
        sealed.isViewOnce = true
        XCTAssertTrue(MessagePieceTarget.isProtected(photo("p1"), in: sealed))
        XCTAssertFalse(MessagePieceTarget.isProtected(photo("p1"), in: lotOfFive))
    }

    func test_pieceMenu_alwaysEndsWithTheWholeMessage() {
        let ctx = MessagePieceMenu.Context(isProtected: true, exits: .unrestricted, canDelete: false)
        XCTAssertEqual(MessagePieceMenu.actions(ctx).last, .wholeMessage,
                       "l'aperçu d'une pièce ne retire jamais l'accès au message entier")
    }

    // MARK: - #9907 — le même geste dans tous les modes de lecture

    private func source(_ relativePath: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try AppSourceGuard.text(at: root.appendingPathComponent(relativePath))
    }

    func test_everyTileSurface_longPressOpensThePiecePreview() throws {
        let bulles = try source("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        XCTAssertEqual(bulles.components(separatedBy: "MessagePieceLongPress(attachmentId: attachment.id").count - 1, 2,
                       "la photo ET la vidéo de grille ouvrent l'aperçu de leur pièce")
        let focal = try source("Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift")
        XCTAssertTrue(focal.contains("MessagePieceLongPress(attachmentId: attachment.id"),
                      "Focal et Script ouvrent l'aperçu de la pièce par le MÊME geste")
    }

    func test_threadCell_injectsThePieceLongPress_exceptInSelectionMode() throws {
        let controller = try source("Meeshy/Features/Main/Views/MessageListViewController.swift")
        XCTAssertTrue(controller.contains(".environment(\\.messagePieceLongPress, selectionModeActive ? nil : pieceLongPressHandler)"))
    }

    // MARK: - #9908 — le menu agit sur la pièce visée

    private let blurredExits = MessageExitOffer(law: .ordinary, holdsBlur: true, isEncrypted: false)

    func test_pieceMenu_clearPiece_offersReplyForwardSaveDeleteThenTheWholeMessage() {
        let ctx = MessagePieceMenu.Context(isProtected: false, exits: .unrestricted, canDelete: true)
        XCTAssertEqual(MessagePieceMenu.actions(ctx), [.replyToPiece, .forwardPiece, .saveMedia, .deletePiece, .wholeMessage])
    }

    /// #9914, #10947 (V2) : la passerelle copie la seule pièce choisie, l'entrée
    /// « Transférer » ouvre l'écran de partage sur CETTE pièce — jamais sur une
    /// pièce protégée, ni quand la loi refuse le transfert du message.
    func test_pieceMenu_forwardsThePiece_onlyWhenTheLawLetsItLeave() {
        let viewOnce = MessageExitOffer(law: .viewOnce, holdsBlur: false, isEncrypted: false)
        XCTAssertFalse(MessagePieceMenu.actions(.init(isProtected: false, exits: viewOnce, canDelete: false)).contains(.forwardPiece))
        XCTAssertFalse(MessagePieceMenu.actions(.init(isProtected: true, exits: .unrestricted, canDelete: false)).contains(.forwardPiece))
    }

    func test_pieceMenu_withoutTheRightToDelete_offersNoDeletion() {
        let ctx = MessagePieceMenu.Context(isProtected: false, exits: .unrestricted, canDelete: false)
        XCTAssertFalse(MessagePieceMenu.actions(ctx).contains(.deletePiece))
    }

    func test_pieceMenu_protectedPiece_neitherQuotesNorSaves_butStaysDeletable() {
        let ctx = MessagePieceMenu.Context(isProtected: true, exits: .unrestricted, canDelete: true)
        XCTAssertEqual(MessagePieceMenu.actions(ctx), [.deletePiece, .wholeMessage])
    }

    func test_pieceMenu_exitLawRefusingSave_offersNoSave() {
        let ctx = MessagePieceMenu.Context(isProtected: false, exits: blurredExits, canDelete: false)
        XCTAssertFalse(MessagePieceMenu.actions(ctx).contains(.saveMedia))
    }

    func test_save_targetedThirdPiece_requestsThatPiece() {
        let request = MessageExitTransport.saveRequest(for: lotOfFive, piece: "p3")
        XCTAssertEqual(request?.attachmentId, "p3", "jamais la première pièce du lot")
    }

    func test_save_targetedProtectedPiece_requestsNothing() {
        let lot = message([photo("p1"), photo("p2", isBlurred: true)])
        XCTAssertNil(MessageExitTransport.saveRequest(for: lot, piece: "p2"))
    }

    func test_save_withoutTarget_keepsTheFirstPieceRule() {
        XCTAssertEqual(MessageExitTransport.saveRequest(for: lotOfFive)?.attachmentId, "p1")
    }

    private func citation(of messageId: String, naming attachmentId: String?, story: Bool = false) -> ReplyReference {
        ReplyReference(messageId: messageId, authorName: "Demo", previewText: "photo",
                       attachmentId: attachmentId, isStoryReply: story)
    }

    func test_replyAnchor_citationNamingThePiece_anchorsIt() {
        let anchor = MessagePieceTarget.replyAnchor(pending: citation(of: "m1", naming: "p3"), pieceId: "p3")
        XCTAssertEqual(anchor, QuotedAttachmentSend(attachmentId: "p3"))
    }

    func test_replyAnchor_citationReplacedByAnotherReply_dropsTheAnchor() {
        XCTAssertNil(MessagePieceTarget.replyAnchor(pending: citation(of: "m2", naming: "p9"), pieceId: "p3"))
        XCTAssertNil(MessagePieceTarget.replyAnchor(pending: nil, pieceId: "p3"))
        XCTAssertNil(MessagePieceTarget.replyAnchor(pending: citation(of: "m1", naming: "p3"), pieceId: nil))
    }

    func test_replyAnchor_storyCitation_neverAnchorsAPiece() {
        XCTAssertNil(MessagePieceTarget.replyAnchor(pending: citation(of: "s1", naming: "p3", story: true), pieceId: "p3"))
    }

    func test_pieceActions_reachThePieceThroughTheThreadPaths() throws {
        let host = try source("Meeshy/Features/Main/Views/ConversationView+LongPressMenu.swift")
        XCTAssertTrue(host.contains("triggerReply(for: message, citing: piece)"), "répondre cite la pièce")
        XCTAssertTrue(host.contains("MessageExitTransport.save(message, piece: piece.id, through: mediaSaveCoordinator)"))
        XCTAssertTrue(host.contains("deleteMedia(targeted: piece.id, of: message)"), "supprimer vise la pièce")
        let send = try source("Meeshy/Features/Main/Views/ConversationView+AttachmentHandlers.swift")
        XCTAssertEqual(send.components(separatedBy: "outgoingAttachmentAnchor").count - 1, 1,
                       "l'ancre est lue une fois et entre dans la relation unique du tap, que portent les trois envois en ligne qui citent")
        XCTAssertTrue(send.contains("ComposerSendRelation.of(route, citing: outgoingAttachmentAnchor)"))
    }

    // MARK: - #9910 — on réagit sur chaque pièce partout

    func test_reactionToggle_firstEmoji_isPosted() {
        let outcome = AttachmentReactionToggle.apply("❤️", summary: nil, mine: nil)
        XCTAssertEqual(outcome, .init(summary: ["❤️": 1], mine: ["❤️"], added: true))
    }

    func test_reactionToggle_emojisStack_neverSwap() {
        let outcome = AttachmentReactionToggle.apply("🔥", summary: ["❤️": 2], mine: ["❤️"])
        XCTAssertEqual(outcome.summary, ["❤️": 2, "🔥": 1])
        XCTAssertEqual(outcome.mine, ["❤️", "🔥"])
    }

    func test_reactionToggle_sameEmojiAgain_isWithdrawn() {
        let outcome = AttachmentReactionToggle.apply("❤️", summary: ["❤️": 1], mine: ["❤️"])
        XCTAssertEqual(outcome, .init(summary: nil, mine: nil, added: false))
    }

    func test_focalGrid_reactionChange_repaintsTheBlock() {
        var reacted = photo("p1")
        reacted.reactionSummary = ["👍": 1]
        let before = FocalAttachmentBlock(items: [photo("p1"), photo("p2")], accentHex: "#31B6BA", messageDeliveryStatus: .sent)
        let after = FocalAttachmentBlock(items: [reacted, photo("p2")], accentHex: "#31B6BA", messageDeliveryStatus: .sent)
        XCTAssertNotEqual(before, after, "une réaction posée doit franchir la porte Equatable de la grille Focal")
    }

    func test_focalTile_offersTheSameReactionGestureAsTheBubbleTile() throws {
        let focal = try source("Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift")
        XCTAssertTrue(focal.contains("FocalPieceDoubleTap(enabled: canReact)"), "le double tap ouvre le sélecteur")
        XCTAssertTrue(focal.contains("AttachmentReactionPickerOverlay(isPresented: $showReactionPicker)"),
                      "le MÊME sélecteur que la tuile de bulle")
        XCTAssertTrue(focal.contains("onReactToAttachment: onReactToAttachment"), "la grille transmet le geste à ses cases")
        let row = try source("Meeshy/Features/Focal/Row/FocalRow.swift")
        XCTAssertTrue(row.contains("onReactToAttachment: actions.onReactToAttachment"), "la rangée câble la réaction par pièce")
    }

    func test_gridVideo_showsItsReactionBadge() throws {
        let bulles = try source("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        guard let start = bulles.range(of: "private var videoBody: some View {"),
              let end = bulles.range(of: "// MARK: - Sub-Views", range: start.upperBound..<bulles.endIndex) else {
            return XCTFail("`videoBody` introuvable — le témoin ne mesure plus rien")
        }
        XCTAssertTrue(bulles[start.upperBound..<end.lowerBound].contains("reactionsBadge"),
                      "la vidéo de grille montre ce qu'elle a récolté")
    }

    /// Recette du 2026-10-10 : un double tap sur une VIDÉO de grille ouvrait le
    /// menu d'édition du message (Select / Picture it / Reply), le double tap de
    /// la cellule n'étant précédé d'aucun geste de la tuile. Il ouvre désormais
    /// le sélecteur de réaction de CETTE pièce, comme la photo voisine.
    func test_gridVideo_doubleTapOpensItsReactionPicker_likeTheImage() throws {
        let bulles = try source("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        guard let start = bulles.range(of: "private var videoBody: some View {"),
              let end = bulles.range(of: "// MARK: - Sub-Views", range: start.upperBound..<bulles.endIndex) else {
            return XCTFail("`videoBody` introuvable — le témoin ne mesure plus rien")
        }
        let video = bulles[start.upperBound..<end.lowerBound]
        XCTAssertTrue(video.contains("QuickReactionDoubleTap(isEnabled: canReactPerImage, piece: offersPiecePreview ? attachment.id : nil)"))
        XCTAssertTrue(video.contains("AttachmentReactionPickerOverlay(isPresented: $showReactionPicker)"))
    }

    func test_fullscreenReaction_reachesAPieceOutsideTheLoadedWindow() throws {
        let gallery = try source("Meeshy/Features/Main/Views/ConversationView+MediaGallery.swift")
        XCTAssertTrue(gallery.contains("viewModel.toggleAttachmentReaction(outOfWindow: piece"))
        XCTAssertTrue(gallery.contains("catalog.applyReaction(bascule, toAttachment: attachment.id)"))
        XCTAssertFalse(gallery.contains("reactableMedia: { catalog.snapshot.isLoaded($0.id) }"),
                       "une pièce de l'index offre la réaction, que le catalogue repeint")
    }

    // MARK: - #9911 — la citation dit combien de pièces porte le message

    private func wholeMessageCitation(pieces: Int?, protected: Bool = false) -> ReplyReference {
        var reference = ReplyReference(messageId: "m1", authorName: "Demo", previewText: "photo",
                                       attachmentType: "image", attachmentIsProtected: protected ? true : nil)
        reference.quotedPieceCount = pieces
        return reference
    }

    func test_extraPieces_sevenTiles_announcesPlusSix() {
        XCTAssertEqual(wholeMessageCitation(pieces: 7).quotedExtraPieceCount, 6)
    }

    func test_extraPieces_singleTile_announcesNothing() {
        XCTAssertNil(wholeMessageCitation(pieces: 1).quotedExtraPieceCount)
    }

    func test_extraPieces_namedPieceOrUnknownCount_announcesNothing() {
        XCTAssertNil(wholeMessageCitation(pieces: nil).quotedExtraPieceCount)
    }

    func test_extraPieces_protectedCitation_announcesNoCount() {
        XCTAssertNil(wholeMessageCitation(pieces: 5, protected: true).quotedExtraPieceCount,
                     "un compte est déjà un fait sur ce que la protection retient")
    }

    func test_pieceCount_aBlobEngravedBeforeTheField_stillDecodes() throws {
        let encoded = try JSONEncoder().encode(wholeMessageCitation(pieces: 3))
        var object = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        object.removeValue(forKey: "quotedPieceCount")
        let legacy = try JSONSerialization.data(withJSONObject: object)
        let decoded = try JSONDecoder().decode(ReplyReference.self, from: legacy)
        XCTAssertNil(decoded.quotedPieceCount)
        XCTAssertEqual(decoded.messageId, "m1")
    }

    func test_spotlight_citationNamingAPiece_lightsThatPiece() {
        let named = citation(of: "m1", naming: "p3")
        XCTAssertEqual(QuotedPieceSpotlight.pieceId(of: named, jumpingTo: "m1"), "p3")
    }

    func test_spotlight_wholeMessageCitation_lightsNothing() {
        var whole = citation(of: "m1", naming: "p1")
        whole.quotedPieceCount = 4
        XCTAssertNil(QuotedPieceSpotlight.pieceId(of: whole, jumpingTo: "m1"),
                     "la face d'une citation du message entier n'a pas choisi sa tuile")
        XCTAssertNil(QuotedPieceSpotlight.pieceId(of: citation(of: "m1", naming: nil), jumpingTo: "m1"))
    }

    func test_spotlight_jumpToAnotherMessageOrAStory_lightsNothing() {
        XCTAssertNil(QuotedPieceSpotlight.pieceId(of: citation(of: "m1", naming: "p3"), jumpingTo: "m2"))
        XCTAssertNil(QuotedPieceSpotlight.pieceId(of: citation(of: "m1", naming: "p3", story: true), jumpingTo: "m1"))
    }

    func test_everyCitationSkin_postsThePlusN() throws {
        for path in ["Meeshy/Features/Main/Views/Bubble/BubbleQuotedReply.swift",
                     "Meeshy/Features/Focal/Row/FocalQuotedReplyView.swift",
                     "Meeshy/Features/Main/Views/ConversationView+ComposerBanners.swift"] {
            XCTAssertTrue(try source(path).contains(".quotedExtraPieces("), "\(path) doit poser « +N »")
        }
        XCTAssertTrue(try source("Meeshy/Features/Main/Views/Bubble/BubbleQuotedReply.swift")
            .contains("quotedPieceCount: reply.quotedPieceCount"), "la porte Equatable de la bulle lit le compte")
    }

    func test_quoteJump_carriesTheCitation_andLightsTheTileWhenItLands() throws {
        let controller = try source("Meeshy/Features/Main/Views/MessageListViewController.swift")
        XCTAssertTrue(controller.contains("onReplyTap: quoteJumpHandler"))
        XCTAssertTrue(controller.contains("focalActions.onReplyTap = quoteJumpHandler"))
        XCTAssertTrue(controller.contains("releasePieceSpotlight(at: indexPath)"))
        XCTAssertTrue(controller.contains(".environment(\\.pieceSpotlight,"))
        let bulles = try source("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        XCTAssertEqual(bulles.components(separatedBy: "PieceSpotlightRing(attachmentId: attachment.id").count - 1, 2)
        XCTAssertTrue(try source("Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift")
            .contains("PieceSpotlightRing(attachmentId: attachment.id"))
    }

    // MARK: - Fail-closed sur la protection du MESSAGE (pièces sans drapeau)

    private func protectedLots() -> [String: Message] {
        let clear = [photo("p1"), photo("p2"), photo("p3")]
        var blurred = message(clear); blurred.isBlurred = true
        var viewOnce = message(clear); viewOnce.isViewOnce = true
        var encrypted = message(clear); encrypted.isEncrypted = true
        var flame = message(clear); flame.effects = MessageEffects(flags: .ephemeral, ephemeralDuration: 300)
        var afterRead = message(clear); afterRead.effects = MessageEffects(flags: [.ephemeral, .ephemeralAfterRead])
        return ["flou": blurred, "vue unique": viewOnce, "chiffré": encrypted,
                "éphémère": flame, "après lecture": afterRead]
    }

    func test_piece_protectedMessageWithUnflaggedPieces_opensNoPiecePreview() {
        for (nature, lot) in protectedLots() {
            XCTAssertTrue(MessagePieceTarget.messageIsProtected(lot), "\(nature) : le message est protégé")
            XCTAssertNil(MessagePieceTarget.piece("p2", in: lot),
                         "\(nature) : l'appui long retombe sur l'aperçu protégé du message")
        }
    }

    func test_pieceMenu_protectedMessageWithUnflaggedPieces_offersNeitherSaveNorReply() {
        for (nature, lot) in protectedLots() {
            let piece = photo("p2")
            XCTAssertTrue(MessagePieceTarget.isProtected(piece, in: lot), "\(nature) : la pièce hérite de la protection")
            let actions = MessagePieceMenu.actions(MessagePieceMenu.Context(
                isProtected: MessagePieceTarget.isProtected(piece, in: lot), exits: lot.exitOffer, canDelete: false))
            XCTAssertFalse(actions.contains(.saveMedia), "\(nature) : rien ne s'enregistre")
            XCTAssertFalse(actions.contains(.replyToPiece), "\(nature) : rien ne se cite")
            XCTAssertNil(MessageExitTransport.saveRequest(for: lot, piece: "p2"), "\(nature) : le transport refuse aussi")
        }
    }

    func test_piece_clearMessage_stillOpensThePiecePreview() {
        XCTAssertFalse(MessagePieceTarget.messageIsProtected(lotOfFive))
        XCTAssertEqual(MessagePieceTarget.piece("p2", in: lotOfFive)?.id, "p2")
    }

    // MARK: - #10800 — le simple toucher d'une tuile ouvre son plein écran

    /// Un appui long posé en `highPriorityGesture` sur la tuile ne laissait
    /// JAMAIS partir son `onTapGesture` (mesuré au simulateur iOS 17.5 : la
    /// case d'un lot de quatre photos restait inerte, l'image seule s'ouvrait).
    /// L'appui de la tuile est SIMULTANÉ, et il part AVANT celui de la rangée.
    func test_pieceLongPress_neverOutranksTheTileTap() throws {
        let modifier = try source("Meeshy/Features/Main/Views/Bubble/MessagePieceLongPress.swift")
        XCTAssertFalse(modifier.contains(".highPriorityGesture("))
        XCTAssertTrue(modifier.contains(".simultaneousGesture("))
    }

    func test_pressClaim_pieceFiresBeforeTheRow_andSilencesIt() {
        XCTAssertLessThan(MessagePressClaim.pieceMinimumDuration, MessagePressClaim.rowMinimumDuration)
        let pressedAt = Date(timeIntervalSince1970: 1_000)
        MessagePressClaim.claim(at: pressedAt.addingTimeInterval(MessagePressClaim.pieceMinimumDuration))

        XCTAssertTrue(MessagePressClaim.isClaimed(at: pressedAt.addingTimeInterval(MessagePressClaim.rowMinimumDuration)),
                      "l'appui de la rangée, qui suit celui de la tuile, ne rouvre pas le menu du message")
    }

    func test_pressClaim_expires_soTheNextRowPressOpensTheMessageMenu() {
        let claimedAt = Date(timeIntervalSince1970: 2_000)
        MessagePressClaim.claim(at: claimedAt)

        XCTAssertFalse(MessagePressClaim.isClaimed(at: claimedAt.addingTimeInterval(1)))
        XCTAssertFalse(MessagePressClaim.isClaimed(at: claimedAt.addingTimeInterval(-1)))
    }

    // MARK: - L'avatar du pied réclame l'appui long (un geste, un effet)

    func test_pressClaim_avatarSilencesTheRowMenu() {
        let claimedAt = Date(timeIntervalSince1970: 3_000)
        MessagePressClaim.claim(.avatar, at: claimedAt.addingTimeInterval(MessagePressClaim.pieceMinimumDuration))

        XCTAssertEqual(MessagePressClaim.claimedBy, .avatar)
        XCTAssertTrue(MessagePressClaim.isClaimed(at: claimedAt.addingTimeInterval(MessagePressClaim.rowMinimumDuration)),
                      "le menu « Répondre » de la rangée ne s'ouvre pas avec « Voir le profil »")
    }

    func test_footerAvatar_claimsThePress() throws {
        let footer = try source("Meeshy/Features/Main/Views/Bubble/BubbleFooter.swift")
        XCTAssertTrue(footer.contains(".modifier(MessageAvatarPressClaim(hasMenu: claimsAvatarPress(sender: sender)))"),
                      "un avatar sans menu ne retient pas la pression de la rangée")
        XCTAssertTrue(footer.contains("PersonAvatarMenu.claimsLongPress("),
                      "la rangée ne réclame la pression que si la loi du menu d'avatar en offre un (#24911)")
    }

    func test_quotedAuthor_prefersStoreThenReference_andNeverOpensWithoutAnId() {
        XCTAssertEqual(QuotedAuthorProfileTarget.userId(quotedSenderUserId: "a", referenceAuthorUserId: "b"), "a")
        XCTAssertEqual(QuotedAuthorProfileTarget.userId(quotedSenderUserId: "", referenceAuthorUserId: "b"), "b")
        XCTAssertEqual(QuotedAuthorProfileTarget.userId(quotedSenderUserId: nil, referenceAuthorUserId: "b"), "b")
        XCTAssertNil(QuotedAuthorProfileTarget.userId(quotedSenderUserId: "", referenceAuthorUserId: nil))
    }

    func test_quotedAuthor_opensThroughRouterOpenProfile() throws {
        let host = try source("Meeshy/Features/Main/Views/MessageListViewController+QuotedMedia.swift")
        XCTAssertTrue(host.contains("router.openProfile("))
        XCTAssertFalse(host.contains("deepLinkProfileUser ="))
        XCTAssertTrue(host.contains("quotedSenderUserId: quoted?.senderUserId"),
                      "senderId est l'identifiant de participation, jamais un compte")
        XCTAssertTrue(host.contains("participantId: quoted.senderId, isAnonymous: true"),
                      "une visiteuse sans compte atteint sa fiche de participation")
    }

    // MARK: - #25184 — « Partager » emporte le média, pas seulement sa légende

    private func captioned(_ attachments: [MessageAttachment], _ content: String = "Image seule avec légende",
                           isEncrypted: Bool = false, expiresAt: Date? = nil) -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "u2", content: content,
                expiresAt: expiresAt, isEncrypted: isEncrypted, attachments: attachments, senderName: "Demo")
    }

    private func sharedMedia(_ payload: MessageShareOutPayload?) -> (request: MediaSaveRequest, caption: String?)? {
        guard case .media(let request, let caption) = payload else { return nil }
        return (request, caption)
    }

    func test_shareOutPayload_photoWithCaption_carriesTheFileAndTheCaption() throws {
        let message = captioned([photo("p1")])
        let shared = try XCTUnwrap(sharedMedia(MessageExitTransport.shareOutPayload(for: message, caption: "Image seule avec légende")),
                                   "une image se partage en FICHIER, jamais en sa seule légende")
        XCTAssertEqual(shared.request.attachmentId, "p1")
        XCTAssertEqual(shared.request.kind, .image)
        XCTAssertEqual(shared.request.remoteURLString, "https://staging.meeshy.me/p1.jpg")
        XCTAssertEqual(shared.request.origin, .transmitted, "un média transmis ne reçoit pas de marque")
        XCTAssertEqual(shared.caption, "Image seule avec légende")
    }

    func test_shareOutPayload_photoWithoutCaption_sharesTheFileAlone() throws {
        let message = captioned([photo("p1")], "")
        let shared = try XCTUnwrap(sharedMedia(MessageExitTransport.shareOutPayload(for: message, caption: "  ")))
        XCTAssertEqual(shared.request.attachmentId, "p1")
        XCTAssertNil(shared.caption, "un média sans légende ne part pas avec une chaîne vide")
    }

    func test_shareOutPayload_targetedVideoInALot_isThatVideo() throws {
        let shared = try XCTUnwrap(sharedMedia(MessageExitTransport.shareOutPayload(for: lotOfFive, caption: "", piece: "v4")))
        XCTAssertEqual(shared.request.attachmentId, "v4")
        XCTAssertEqual(shared.request.kind, .video)
    }

    func test_shareOutPayload_mediaBehindAPlace_isTheMedia() throws {
        let shared = try XCTUnwrap(sharedMedia(MessageExitTransport.shareOutPayload(for: captioned([place("l1"), video("v1")]), caption: "")))
        XCTAssertEqual(shared.request.attachmentId, "v1")
    }

    func test_shareOutPayload_textOnly_isTheDisplayedText() {
        XCTAssertEqual(MessageExitTransport.shareOutPayload(for: captioned([], "Bonjour"), caption: "Hello"), .text("Hello"))
    }

    func test_shareOutPayload_nothingToShare_isNil() {
        XCTAssertNil(MessageExitTransport.shareOutPayload(for: captioned([], ""), caption: ""))
    }

    func test_shareOutPayload_viewOncePiece_neverLeavesMeeshy() {
        XCTAssertNil(sharedMedia(MessageExitTransport.shareOutPayload(for: captioned([photo("p1", isViewOnce: true)]), caption: "x")))
    }

    func test_shareOutPayload_blurredPiece_neverLeavesMeeshy() {
        XCTAssertNil(sharedMedia(MessageExitTransport.shareOutPayload(for: captioned([photo("p1", isBlurred: true)]), caption: "x")))
    }

    func test_shareOutPayload_ephemeralMessage_sharesNothing() {
        let message = captioned([photo("p1")], expiresAt: Date().addingTimeInterval(3600))
        XCTAssertNil(MessageExitTransport.shareOutPayload(for: message, caption: "x"))
    }

    func test_shareOutPayload_encryptedMessage_sharesTheCaptionButNeverTheFile() {
        let message = captioned([photo("p1")], isEncrypted: true)
        XCTAssertEqual(MessageExitTransport.shareOutPayload(for: message, caption: "Légende"), .text("Légende"),
                       "le fichier d'un message chiffré ne quitte pas Meeshy ; sa légende suit la loi de sortie")
    }

    func test_shareOutPayload_targetedPieceFromElsewhere_isNil() {
        XCTAssertNil(MessageExitTransport.shareOutPayload(for: lotOfFive, caption: "x", piece: "ailleurs"))
    }

    func test_shareSheets_shareThePayload_neverTheBareText() throws {
        let sheets = try source("Meeshy/Features/Main/Views/ConversationView+Forward.swift")
        XCTAssertTrue(sheets.contains("MessageExitTransport.sendSheetShareOut("),
                      "« Partager », dans la feuille d'envoi, passe par la loi qui emporte le média (#25184, #25346)")
        XCTAssertFalse(sheets.contains("translatedContent ?? msg.content])"),
                       "la feuille système ne reçoit plus la seule légende")
    }

    // MARK: - #25346 — le « Partager » de la feuille d'envoi emporte ce que le lecteur LIT

    func test_sendSheetShareOut_translatedTextMessage_sharesTheDisplayedTranslation() {
        let message = captioned([], "Hello")
        XCTAssertEqual(MessageExitTransport.sendSheetShareOut(for: message, displayedText: "Bonjour", piece: nil, sharesAlone: true),
                       .text("Bonjour"), "un lecteur qui lit « Bonjour » partage « Bonjour », jamais l'original")
    }

    func test_sendSheetShareOut_translatedCaption_travelsWithTheFile() throws {
        let message = captioned([photo("p1")], "Hello")
        let shared = try XCTUnwrap(sharedMedia(MessageExitTransport.sendSheetShareOut(
            for: message, displayedText: "Bonjour", piece: nil, sharesAlone: true)))
        XCTAssertEqual(shared.request.attachmentId, "p1")
        XCTAssertEqual(shared.caption, "Bonjour", "la légende d'un média part dans la langue où la bulle l'affiche")
    }

    func test_sendSheetShareOut_targetedPiece_sharesTheFileWithoutTheMessageText() throws {
        let shared = try XCTUnwrap(sharedMedia(MessageExitTransport.sendSheetShareOut(
            for: lotOfFive, displayedText: "Bonjour", piece: "v4", sharesAlone: true)))
        XCTAssertEqual(shared.request.attachmentId, "v4")
        XCTAssertNil(shared.caption, "une pièce choisie dans un lot part seule")
    }

    func test_sendSheetShareOut_severalMessages_leavesTheSheetToItsOwnText() {
        XCTAssertNil(MessageExitTransport.sendSheetShareOut(for: captioned([], "Hello"), displayedText: "Bonjour",
                                                            piece: nil, sharesAlone: false))
    }

    func test_sendSheet_sharesTheDisplayedText_throughTheLaw() throws {
        let sheets = try source("Meeshy/Features/Main/Views/ConversationView+Forward.swift")
        XCTAssertTrue(sheets.contains("MessageExitTransport.sendSheetShareOut("),
                      "la feuille d'envoi lit la loi, elle ne trie plus le texte hors du partage")
        XCTAssertTrue(sheets.contains("displayedText: MessageExitTransport.displayedText(message, in: viewModel)"),
                      "le texte partagé est celui que la bulle affiche (Prisme)")
        XCTAssertFalse(sheets.contains("case .media = payload"),
                       "un message texte ne retombe plus sur le texte original de la feuille")
    }

    // MARK: - #25188 — UN média offre les mêmes actions, sous les mêmes noms, partout

    private func everyOffer() -> MediaPieceActionLaw.Offers {
        MediaPieceActionLaw.Offers(react: true, reply: true, forward: true, imager: true,
                                   save: true, keepInKernel: true, postIt: true)
    }

    func test_mediaPieceActions_everyOffer_followsTheCanonicalOrder() {
        XCTAssertEqual(MediaPieceActionLaw.actions(everyOffer(), isProtected: false),
                       [.react, .reply, .forward, .imager, .save, .keepInKernel, .postIt])
    }

    func test_mediaPieceActions_protectedPiece_offersNothing() {
        XCTAssertEqual(MediaPieceActionLaw.actions(everyOffer(), isProtected: true), [],
                       "une vue unique, un flou ou un chiffré ne sortent par aucune action")
    }

    func test_mediaPieceActions_closedOffer_isAbsent_neverGreyed() {
        let offers = MediaPieceActionLaw.Offers(save: true, postIt: true)
        XCTAssertEqual(MediaPieceActionLaw.actions(offers, isProtected: false), [.save, .postIt])
    }

    func test_mediaPieceActions_namesEveryActionWithTheMessageVerb() {
        let verbs = MediaPieceAction.allCases.map(\.verb)
        XCTAssertEqual(verbs, [nil, .reply, .forward, .imager, .saveMedia, .keepInKernel, .postIt],
                       "« Créer avec ce média » n'existe plus : c'est « Post it », le verbe du menu du message")
        XCTAssertEqual(MediaPieceAction.postIt.label, MessageActionVerb.postIt.label)
        XCTAssertEqual(MediaPieceAction.postIt.symbol, MessageActionVerb.postIt.symbol)
        XCTAssertEqual(MediaPieceAction.forward.label, MessageActionVerb.forward.label)
    }

    func test_pieceMenu_followsTheOrderOfTheMediaLaw() {
        let ctx = MessagePieceMenu.Context(isProtected: false, exits: .unrestricted, canDelete: false,
                                           offersKernel: true)
        let media = MessagePieceMenu.actions(ctx).compactMap(MediaPieceAction.init(pieceMenuAction:))
        XCTAssertEqual(media, [.reply, .forward, .save, .keepInKernel],
                       "le menu d'une pièce de la bulle lit la même loi que le plein écran")
    }

    func test_everyMediaSurface_readsTheMediaLaw() throws {
        for site in ["Meeshy/Features/Main/Views/ConversationMediaGalleryView+Actions.swift",
                     "Meeshy/Features/Main/Views/AudioFullscreenPage.swift"] {
            let code = try source(site)
            XCTAssertTrue(code.contains("MediaPieceActionLaw.actions("), "\(site) ne lit pas la loi des actions d'un média")
            XCTAssertFalse(code.contains("\"media.compose.title\""),
                           "\(site) nomme encore « Post it » « Créer avec ce média »")
        }
        let hub = try source("Meeshy/Features/Main/Components/MediaHub/ConversationMediaHubView.swift")
        XCTAssertTrue(hub.contains("MessageActionVerb.goToMessage.symbol"),
                      "« Aller au message » porte le glyphe du menu du message")
        XCTAssertFalse(hub.contains("\"arrow.turn.up.left\""))
    }

    // MARK: - #25346 — « Envoyer » ouvre la feuille d'envoi, où vit « Partager »

    func test_mediaPieceForward_saysForwardWithTheForwardArrow() {
        XCTAssertEqual(MediaPieceAction.forward.label,
                       String(localized: "forward.title", defaultValue: "Transférer", bundle: .main))
        XCTAssertEqual(MediaPieceAction.forward.symbol, "arrowshape.turn.up.right")
    }

    func test_pieceMenu_forwardRefusedButShareAllowed_stillOffersSend() {
        let ctx = MessagePieceMenu.Context(isProtected: false, exits: .unrestricted, canDelete: false, canForward: false)
        XCTAssertTrue(MessagePieceMenu.actions(ctx).contains(.forwardPiece),
                      "la pièce sortait par « Partager » : « Envoyer » mène à la feuille qui le porte")
    }

    func test_pieceMenu_protectedPiece_offersNoSend() {
        let ctx = MessagePieceMenu.Context(isProtected: true, exits: .unrestricted, canDelete: false, canForward: false)
        XCTAssertFalse(MessagePieceMenu.actions(ctx).contains(.forwardPiece), "un média protégé ne part ni dans Meeshy ni dehors")
    }

    func test_galleryMenu_sharesAtTheTopLevelOnlyWithoutASendSheet() throws {
        let menu = try source("Meeshy/Features/Main/Views/ConversationMediaGalleryView+Menu.swift")
        XCTAssertTrue(menu.contains("if subject.offersExternalShare(hasSendSheet: onForwardMedia != nil, piece: currentAttachment) {"),
                      "dans une conversation, « Partager » vit dans la feuille d'envoi, pas dans le ⋯")
        let piece = photo("p1")
        let subject = GallerySaveSubject.media(MediaSaveRequest(kind: .image, origin: .transmitted,
                                                                remoteURLString: piece.fileUrl))
        XCTAssertFalse(subject.offersExternalShare(hasSendSheet: true, piece: piece), "la feuille d'envoi porte « Partager »")
        XCTAssertTrue(subject.offersExternalShare(hasSendSheet: false, piece: piece), "sans feuille d'envoi, le ⋯ le garde")
        XCTAssertFalse(subject.offersExternalShare(hasSendSheet: false, piece: photo("p2", isBlurred: true)),
                       "jamais sur un média protégé")
        XCTAssertTrue(menu.contains("MessageActionVerb.forward"), "le ⋯ garde « Envoyer », le verbe de la table")
    }
}
