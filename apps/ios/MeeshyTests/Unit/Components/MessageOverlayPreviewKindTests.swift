import XCTest
import MeeshySDK
@testable import Meeshy

/// **L'aperçu d'appui long d'un message suit le mode de lecture du fil**
/// (#11208, décision #11204, qui supplante la directive du 2026-08-23).
///
/// En Script et en Focal, la cellule pressée est une rangée plate : l'aperçu
/// rend la MÊME rangée. En Bulles, en Rivière et dans le Résumé, il rend la
/// bulle. Une loi pure le décide, jamais un booléen recopié à la main.
@MainActor
final class MessageOverlayPreviewKindTests: XCTestCase {

    func test_resolve_script_isTheFlatRow() {
        XCTAssertEqual(MessageOverlayPreviewKind.resolve(readingMode: .script), .flatRow)
    }

    func test_resolve_focal_isTheFlatRow() {
        XCTAssertEqual(MessageOverlayPreviewKind.resolve(readingMode: .focal), .flatRow)
    }

    func test_resolve_bubbles_isTheBubble() {
        XCTAssertEqual(MessageOverlayPreviewKind.resolve(readingMode: .bubbles), .bubble)
    }

    func test_resolve_river_isTheBubble() {
        XCTAssertEqual(MessageOverlayPreviewKind.resolve(readingMode: .river), .bubble)
    }

    func test_resolve_summary_isTheBubble() {
        XCTAssertEqual(MessageOverlayPreviewKind.resolve(readingMode: .summary), .bubble)
    }

    /// La loi est celle du fil, cas pour cas : un mode qui rend une rangée plate
    /// dans la liste rend une rangée plate dans l'aperçu, et seulement lui.
    func test_resolve_matchesTheThreadRowForEveryMode() {
        for mode in ConversationReadingMode.allCases {
            XCTAssertEqual(MessageOverlayPreviewKind.resolve(readingMode: mode) == .flatRow, mode.usesFlatRow, "\(mode)")
        }
    }

    /// La densité de la rangée est celle de la cellule (`focalRowInput`).
    func test_density_script_isScript_andFocal_isFocal() {
        XCTAssertEqual(MessageOverlayPreviewKind.density(for: .script), .script)
        XCTAssertEqual(MessageOverlayPreviewKind.density(for: .focal), .focal)
    }

    /// Le fil transmet son mode à l'overlay : la bande de drapeaux du texte
    /// servi (`previewServedText`) et la face de l'aperçu lisent la même valeur.
    func test_threadLanguage_flatRowFollowsTheReadingMode() {
        XCTAssertTrue(MessageOverlayMenu.ThreadLanguage(readingMode: .script).usesFlatRow)
        XCTAssertFalse(MessageOverlayMenu.ThreadLanguage(readingMode: .bubbles).usesFlatRow)
        XCTAssertFalse(MessageOverlayMenu.ThreadLanguage().usesFlatRow, "sans mode transmis, l'aperçu est une bulle")
    }

    /// La rangée se pose à 16 pt des bords de l'écran, comme une carte.
    func test_flatRowMargin_isSixteenPoints() {
        XCTAssertEqual(MessageOverlayCellPreview.flatRowMargin, 16)
    }

    /// Sous « Réduire les animations », l'entrée est un fondu bref, jamais un ressort.
    func test_reducedMotionEntrance_isAShortFade() {
        XCTAssertEqual(MessageOverlayMenu.reducedMotionFadeDuration, 0.18, accuracy: 0.0001)
    }

    // MARK: - Le cadre de la cellule passe dans le repère de l'overlay

    /// iPad, paysage : la conversation vit dans la colonne de droite, à 400 pt
    /// du bord de la fenêtre. Le cadre de la cellule arrive en coordonnées de
    /// FENÊTRE (`cellFrameInWindow`) ; l'overlay place l'aperçu dans SON repère.
    /// Sans conversion, la bulle s'ouvrait 400 pt à droite de sa cellule.
    func test_sourceFrame_conversationInTheRightColumn_isShiftedIntoTheOverlay() {
        let local = MessageOverlayMenu.sourceFrame(
            windowFrame: CGRect(x: 450, y: 300, width: 320, height: 60),
            containerOrigin: CGPoint(x: 400, y: 0))

        XCTAssertEqual(local, CGRect(x: 50, y: 300, width: 320, height: 60))
    }

    func test_sourceFrame_overlayAtTheWindowOrigin_isUnchanged() {
        let frame = CGRect(x: 16, y: 420, width: 343, height: 72)

        XCTAssertEqual(MessageOverlayMenu.sourceFrame(windowFrame: frame, containerOrigin: .zero), frame)
    }

    func test_sourceFrame_overlayBelowTheWindowTop_isShiftedUp() {
        let local = MessageOverlayMenu.sourceFrame(
            windowFrame: CGRect(x: 16, y: 420, width: 343, height: 72),
            containerOrigin: CGPoint(x: 0, y: 24))

        XCTAssertEqual(local, CGRect(x: 16, y: 396, width: 343, height: 72))
    }

    /// Sans cellule matérialisée, aucun cadre : l'aperçu se pose au centre, et
    /// la conversion ne fabrique pas un cadre là où il n'y en a pas.
    func test_sourceFrame_noCellFrame_staysZero() {
        XCTAssertEqual(MessageOverlayMenu.sourceFrame(windowFrame: .zero, containerOrigin: CGPoint(x: 400, y: 0)), .zero)
    }
}

/// **En Rivière, l'aperçu d'appui long est la bulle de la Rivière, posée à sa
/// place** (#12630, décision #11204 : l'aperçu suit le mode de lecture).
///
/// La cellule pressée est une `RiverBubbleView` — couleur de couloir, en-tête
/// d'identité, largeur de couloir — et non une `ThemedMessageBubble`. Son cadre
/// est publié dans le repère du pane (`RiverCoordinateSpace`), pas dans celui
/// de la fenêtre que l'overlay attend : l'hôte de la Rivière le convertit.
@MainActor
final class RiverOverlayPreviewTests: XCTestCase {

    // MARK: - Fabriques

    private func content(messageId: String = "m1") -> RiverBubbleContent {
        RiverBubbleContent(
            bubble: RiverLaneResolver.RiverBubble(
                messageId: messageId, laneId: "u2", laneIndex: 1, rank: 4, createdAtMs: 0,
                isViewer: false, replyToMessageId: nil, isFirstInGroup: true, isSystem: false),
            senderDisplayName: "Minjun",
            colorSeed: "Minjun",
            timeString: "10:42",
            text: "On se retrouve à la gare ?",
            layout: .lanes)
    }

    private func face(messageId: String = "m1", width: CGFloat = 252) -> RiverOverlayFace {
        RiverOverlayFace(content: content(messageId: messageId), contentWidth: width)
    }

    private func message(id: String = "m1", clientMessageId: String? = nil) -> Message {
        Message(id: id, clientMessageId: clientMessageId, conversationId: "c1", senderId: "u2",
                content: "On se retrouve à la gare ?", senderName: "Minjun")
    }

    private func bubbleFace(for message: Message) -> MessageOverlayCellPreview.Face {
        let overlay = MessageOverlayMenu(
            message: message, contactColor: "#6366F1",
            messageBubbleFrame: .zero, isPresented: .constant(true))
        return .bubble(overlay.previewBubble)
    }

    // MARK: - La face montrée

    func test_displayedFace_riverFaceForThePressedMessage_isTheRiverBubble() {
        let message = message()
        let shown = MessageOverlayCellPreview.displayedFace(bubbleFace(for: message), river: face(), message: message)
        XCTAssertEqual(shown, .river(face()), "En Rivière, l'aperçu rend la bulle du couloir, pas celle du fil.")
    }

    func test_displayedFace_withoutRiverFace_keepsTheThreadBubble() {
        let message = message()
        let bubble = bubbleFace(for: message)
        XCTAssertEqual(MessageOverlayCellPreview.displayedFace(bubble, river: nil, message: message), bubble)
    }

    /// La bulle du couloir porte le voile du fil ; l'aperçu d'un message
    /// flouté rend la bulle du fil, voile levé (#18856).
    func test_displayedFace_blurredMessage_keepsTheUnveiledThreadBubble() {
        var message = message()
        message.isBlurred = true
        let bubble = bubbleFace(for: message)
        XCTAssertEqual(MessageOverlayCellPreview.displayedFace(bubble, river: face(), message: message), bubble)
    }

    func test_previewBubble_ofABlurredMessage_isUnveiled() {
        var message = message()
        message.isBlurred = true
        let overlay = MessageOverlayMenu(
            message: message, contactColor: "#6366F1",
            messageBubbleFrame: .zero, isPresented: .constant(true))
        XCTAssertFalse(overlay.previewBubble.message.holdsBlur)
    }

    func test_displayedFace_riverFaceOfAnotherMessage_isIgnored() {
        let message = message(id: "m2")
        let bubble = bubbleFace(for: message)
        XCTAssertEqual(MessageOverlayCellPreview.displayedFace(bubble, river: face(messageId: "m1"), message: message), bubble,
                       "La face d'un autre message ne s'impose jamais à l'aperçu.")
    }

    /// Un envoi optimiste accusé pendant que le menu est ouvert change d'id
    /// (#12627) : la face reste celle de la bulle pressée.
    func test_displayedFace_acknowledgedSend_keepsTheRiverFaceOfItsOptimisticRow() {
        let served = message(id: "srv1", clientMessageId: "cid_1")
        let shown = MessageOverlayCellPreview.displayedFace(bubbleFace(for: served), river: face(messageId: "cid_1"), message: served)
        XCTAssertEqual(shown, .river(face(messageId: "cid_1")))
    }

    // MARK: - Le cadre, du pane à la fenêtre

    /// iPad en vue partagée : la conversation commence à 320 pt du bord de la
    /// fenêtre, sous 60 pt de barre. Le cadre publié dans le pane se décale
    /// d'autant ; il ne se lit plus comme un cadre de fenêtre.
    func test_windowFrame_iPadSplitView_shiftsByThePaneOrigin() {
        let frame = RiverPressedCell.windowFrame(
            paneFrame: CGRect(x: 40, y: 300, width: 252, height: 88),
            paneInWindow: CGRect(x: 320, y: 60, width: 500, height: 1000),
            width: 252)
        XCTAssertEqual(frame, CGRect(x: 360, y: 360, width: 252, height: 88))
    }

    /// iPhone plein écran : le pane est à l'origine de la fenêtre, le cadre
    /// d'une bulle visible ne bouge pas.
    func test_windowFrame_iPhoneFullScreen_visibleBubble_isUnchanged() {
        let bubble = CGRect(x: 30, y: 412, width: 252, height: 96)
        let frame = RiverPressedCell.windowFrame(
            paneFrame: bubble, paneInWindow: CGRect(x: 0, y: 0, width: 402, height: 874), width: 252)
        XCTAssertEqual(frame, bubble)
    }

    /// Un couloir à moitié défilé hors de l'écran : l'aperçu ne se pose pas
    /// coupé, il revient à 16 pt du bord du pane.
    func test_windowFrame_laneScrolledOffTheLeadingEdge_isHeldSixteenPointsIn() {
        let frame = RiverPressedCell.windowFrame(
            paneFrame: CGRect(x: -120, y: 200, width: 252, height: 60),
            paneInWindow: CGRect(x: 320, y: 0, width: 500, height: 1000),
            width: 252)
        XCTAssertEqual(frame.minX, 336)
        XCTAssertEqual(frame.minY, 200)
    }

    func test_windowFrame_laneBeyondTheTrailingEdge_isHeldSixteenPointsIn() {
        let frame = RiverPressedCell.windowFrame(
            paneFrame: CGRect(x: 600, y: 200, width: 252, height: 60),
            paneInWindow: CGRect(x: 0, y: 0, width: 402, height: 874),
            width: 252)
        XCTAssertEqual(frame.maxX, 386)
    }

    /// Un pince a élargi les couloirs au-delà de l'écran : la bulle de l'aperçu
    /// prend la largeur qui tient entre les deux marges.
    func test_make_bubbleWiderThanThePane_fitsBetweenTheMargins() {
        let pressed = RiverPressedCell.make(
            messageId: "m1", content: content(),
            paneFrame: CGRect(x: 0, y: 100, width: 520, height: 60),
            paneInWindow: CGRect(x: 0, y: 0, width: 402, height: 874),
            bubbleWidth: 520)
        XCTAssertEqual(pressed.windowFrame, CGRect(x: 16, y: 100, width: 370, height: 60))
        XCTAssertEqual(pressed.face.contentWidth, 370)
    }

    func test_make_carriesTheBubbleAsPainted() {
        let pressed = RiverPressedCell.make(
            messageId: "m1", content: content(),
            paneFrame: CGRect(x: 30, y: 100, width: 252, height: 60),
            paneInWindow: CGRect(x: 0, y: 0, width: 402, height: 874),
            bubbleWidth: 252)
        XCTAssertEqual(pressed.messageId, "m1")
        XCTAssertEqual(pressed.face, face())
    }

    /// La bulle n'a pas encore publié son cadre : aucun cadre fabriqué,
    /// l'overlay retombe sur son placement par défaut.
    func test_make_unmeasuredBubble_hasNoWindowFrame() {
        let pressed = RiverPressedCell.make(
            messageId: "m1", content: content(), paneFrame: nil,
            paneInWindow: CGRect(x: 0, y: 0, width: 402, height: 874), bubbleWidth: 252)
        XCTAssertNil(pressed.windowFrame)
        XCTAssertEqual(pressed.face.contentWidth, 252)
    }

    func test_edgeMargin_isTheMarginOfEveryPreviewBubble() {
        XCTAssertEqual(RiverPressedCell.edgeMargin, MessageOverlayCellPreview.bubbleMargin)
        XCTAssertEqual(RiverPressedCell.edgeMargin, 16)
    }

    // MARK: - Le câblage, de la bulle pressée à l'aperçu

    private func source(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    func test_riverFace_rendersTheRiverBubbleView_withoutItsRowSeam() throws {
        let cell = try source("Meeshy/Features/Main/Components/MessageOverlayCellPreview.swift")
        XCTAssertTrue(cell.contains("switch Self.displayedFace(face, river: riverFace, message: message)"),
                      "L'aperçu rend la face MONTRÉE, celle que la Rivière remet.")
        XCTAssertTrue(cell.contains("RiverBubbleView(content: river.content, contentWidth: river.contentWidth, drawsTopSeam: false)"),
                      "La face Rivière monte la `RiverBubbleView` du couloir, sans la respiration du rang.")
        XCTAssertTrue(cell.contains(".transformPreference(MessageFramePreferenceKey.self) { $0 = [:] }"),
                      "Le cadre de l'aperçu ne remonte pas jusqu'au suivi des bulles du fil.")
    }

    func test_pressedBubble_travelsFromTheRiverToTheOverlay() throws {
        let stream = try source("Meeshy/Features/River/View/RiverStreamHost.swift")
        XCTAssertTrue(stream.contains("paneFrame: frames[messageId]"), "L'hôte lit le cadre publié de la bulle pressée.")
        XCTAssertTrue(stream.contains("paneInWindow: paneAnchor.frame"), "…et le convertit par l'origine du pane dans la fenêtre.")
        let host = try source("Meeshy/Features/Main/Views/ConversationView.swift")
        let gestures = try source("Meeshy/Features/Main/Views/ConversationView+MessageGestures.swift")
        XCTAssertTrue(host.contains("presentMenu: { longPressDispatcher.handle($0, cellFrame: $1.windowFrame, pieceId: nil, riverFace: $1.face) }")
                        && gestures.contains("riverFace: $3) }"),
                      "La Rivière ouvre le menu à la place de la bulle, avec sa face.")
        let layer = try source("Meeshy/Features/Main/Views/ConversationLayers/ConversationBodyPresentations.swift")
        XCTAssertTrue(layer.contains(".environment(\\.riverOverlayFace, overlayState.overlayRiverFace)"),
                      "L'overlay reçoit la face tenue par l'état des surcouches.")
    }
}

/// **L'aperçu d'appui long LIT les vocaux et les vidéos, dans les TROIS modes**
/// (#11339, décision porteur, option B).
///
/// Seule la zone de lecture d'une pièce se touche ; le reste de l'aperçu garde
/// le glissement du cluster. La loi ne dépend PAS du mode de lecture : Bulles,
/// Script et Focal lisent ensemble, jamais un seul. Et l'aperçu ne lit jamais
/// ce que le fil retient (vue unique, flou, chiffré scellé, échu).
@MainActor
final class MessageOverlayPreviewTouchTests: XCTestCase {

    // MARK: - Fabriques

    private func voice(id: String = "a1", isViewOnce: Bool = false, isBlurred: Bool = false) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "v.m4a", mimeType: "audio/mp4",
                          fileUrl: "https://cdn/orig-ko.m4a", isViewOnce: isViewOnce, isBlurred: isBlurred)
    }

    private func video(id: String = "v1", fileUrl: String = "https://cdn/clip.mp4") -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "clip.mp4", mimeType: "video/mp4", fileUrl: fileUrl)
    }

    private func photo(id: String = "p1") -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "p.jpg", mimeType: "image/jpeg", fileUrl: "https://cdn/p.jpg")
    }

    private func message(_ attachments: [MessageAttachment], content: String = "",
                         viewOnce: Bool = false, blurred: Bool = false, encrypted: Bool = false,
                         expiresAt: Date? = nil) -> Message {
        var message = Message(id: "m1", conversationId: "c1", senderId: "u2", content: content,
                              originalLanguage: "ko", expiresAt: expiresAt, isEncrypted: encrypted,
                              attachments: attachments, senderName: "Minjun")
        message.isViewOnce = viewOnce
        message.isBlurred = blurred
        return message
    }

    // MARK: - Les trois modes lisent ensemble

    func test_resolve_voice_isPlayable_inEveryReadingMode() {
        for mode in ConversationReadingMode.allCases {
            let touch = MessageOverlayPreviewTouch.resolve(message: message([voice()]), readingMode: mode)
            XCTAssertEqual(touch.playableAttachmentIds, ["a1"], "\(mode)")
            XCTAssertTrue(touch.offersPlayback, "\(mode)")
        }
    }

    func test_resolve_video_isPlayable_inEveryReadingMode() {
        for mode in ConversationReadingMode.allCases {
            let touch = MessageOverlayPreviewTouch.resolve(message: message([video()]), readingMode: mode)
            XCTAssertEqual(touch.playableAttachmentIds, ["v1"], "\(mode)")
        }
    }

    /// La face suit le mode (#11208) ; la zone tactile, elle, ne le suit pas.
    func test_resolve_kindFollowsTheMode_butTheZoneDoesNot() {
        let script = MessageOverlayPreviewTouch.resolve(message: message([voice(), video()]), readingMode: .script)
        let focal = MessageOverlayPreviewTouch.resolve(message: message([voice(), video()]), readingMode: .focal)
        let bubbles = MessageOverlayPreviewTouch.resolve(message: message([voice(), video()]), readingMode: .bubbles)

        XCTAssertEqual(script.kind, .flatRow)
        XCTAssertEqual(focal.kind, .flatRow)
        XCTAssertEqual(bubbles.kind, .bubble)
        XCTAssertEqual(script.playableAttachmentIds, bubbles.playableAttachmentIds)
        XCTAssertEqual(focal.playableAttachmentIds, bubbles.playableAttachmentIds)
    }

    // MARK: - Par type

    func test_resolve_textOnly_offersNoPlayback() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([], content: "Bonjour"), readingMode: .bubbles)
        XCTAssertFalse(touch.offersPlayback, "un texte reste une image : tout part au glissement du cluster")
    }

    func test_resolve_photo_isNotAPlaybackZone() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([photo(), voice()]), readingMode: .focal)
        XCTAssertEqual(touch.playableAttachmentIds, ["a1"])
    }

    func test_resolve_videoWithoutFile_isNotPlayable() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([video(fileUrl: "")]), readingMode: .bubbles)
        XCTAssertFalse(touch.offersPlayback)
    }

    // MARK: - Le carrousel défile au doigt (#18824)

    func test_resolve_severalVisuals_scrollTheCarousel_inEveryReadingMode() {
        for mode in ConversationReadingMode.allCases {
            let touch = MessageOverlayPreviewTouch.resolve(
                message: message([photo(id: "p1"), photo(id: "p2"), video()]), readingMode: mode)
            XCTAssertTrue(touch.scrollsCarousel, "\(mode)")
            XCTAssertTrue(touch.offersTouch, "\(mode)")
            XCTAssertEqual(touch.touchZoneIds, ["v1", MessageOverlayPreviewTouch.carouselZoneId], "\(mode)")
        }
    }

    func test_resolve_singlePhoto_staysAnImage() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([photo()]), readingMode: .bubbles)
        XCTAssertFalse(touch.scrollsCarousel)
        XCTAssertFalse(touch.offersTouch, "une seule photo : tout part au glissement du cluster")
    }

    func test_resolve_photoAndVoice_isNoCarousel() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([photo(), voice()]), readingMode: .bubbles)
        XCTAssertFalse(touch.scrollsCarousel)
        XCTAssertEqual(touch.touchZoneIds, ["a1"])
    }

    func test_resolve_protectedCarousel_staysInert() {
        let photos = [photo(id: "p1"), photo(id: "p2")]
        for protected in [message(photos, viewOnce: true),
                          message(photos, encrypted: true), message(photos, expiresAt: Date().addingTimeInterval(-1))] {
            let touch = MessageOverlayPreviewTouch.resolve(message: protected, readingMode: .bubbles)
            XCTAssertFalse(touch.scrollsCarousel)
            XCTAssertFalse(touch.offersTouch)
        }
    }

    func test_holes_keepTheCarouselZone() {
        let bounds = CGRect(x: 0, y: 0, width: 300, height: 400)
        let carousel = CGRect(x: 0, y: 0, width: 260, height: 340)
        let touch = MessageOverlayPreviewTouch.resolve(
            message: message([photo(id: "p1"), photo(id: "p2")]), readingMode: .focal)

        let holes = MessageOverlayPreviewTouch.holes(
            zones: [(attachmentId: MessageOverlayPreviewTouch.carouselZoneId, frame: carousel)],
            playable: touch.touchZoneIds, in: bounds)

        XCTAssertEqual(holes, [carousel])
    }

    // MARK: - Jamais lisible si le fil ne le lit pas

    func test_resolve_viewOnceMessage_offersNoPlayback() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([video()], viewOnce: true), readingMode: .bubbles)
        XCTAssertFalse(touch.offersPlayback)
    }

    func test_resolve_viewOncePiece_offersNoPlayback() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([voice(isViewOnce: true)]), readingMode: .script)
        XCTAssertFalse(touch.offersPlayback)
    }

    func test_resolve_blurredMessage_offersPlayback() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([video()], blurred: true), readingMode: .focal)
        XCTAssertTrue(touch.offersPlayback, "l'appui long lit la vidéo d'un message flouté (#18856)")
    }

    func test_resolve_blurredPiece_offersPlayback() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([voice(isBlurred: true)]), readingMode: .bubbles)
        XCTAssertTrue(touch.offersPlayback)
    }

    func test_resolve_blurredCarousel_scrolls() {
        let touch = MessageOverlayPreviewTouch.resolve(
            message: message([photo(id: "p1"), photo(id: "p2")], blurred: true), readingMode: .bubbles)
        XCTAssertTrue(touch.scrollsCarousel)
    }

    func test_resolve_sealedEncryptedMessage_offersNoPlayback() {
        let touch = MessageOverlayPreviewTouch.resolve(message: message([voice()], encrypted: true), readingMode: .bubbles)
        XCTAssertFalse(touch.offersPlayback, "chiffré et illisible ici : le fil montre un cadenas, l'aperçu aussi")
    }

    func test_resolve_expiredEphemeral_offersNoPlayback() {
        let now = Date()
        let touch = MessageOverlayPreviewTouch.resolve(
            message: message([voice()], expiresAt: now.addingTimeInterval(-1)), readingMode: .bubbles, now: now)
        XCTAssertFalse(touch.offersPlayback)
    }

    /// Un éphémère VIVANT se lit dans le fil : l'aperçu le lit aussi.
    func test_resolve_liveEphemeral_isPlayable() {
        let now = Date()
        let touch = MessageOverlayPreviewTouch.resolve(
            message: message([voice()], expiresAt: now.addingTimeInterval(600)), readingMode: .focal, now: now)
        XCTAssertEqual(touch.playableAttachmentIds, ["a1"])
    }

    // MARK: - Les trous du masque

    func test_holes_keepOnlyPlayableZones_clippedToTheBounds() {
        let bounds = CGRect(x: 0, y: 0, width: 300, height: 200)
        let holes = MessageOverlayPreviewTouch.holes(
            zones: [(attachmentId: "a1", frame: CGRect(x: 10, y: 150, width: 200, height: 80)),
                    (attachmentId: "p1", frame: CGRect(x: 0, y: 0, width: 300, height: 100))],
            playable: ["a1"], in: bounds)

        XCTAssertEqual(holes, [CGRect(x: 10, y: 150, width: 200, height: 50)])
    }

    func test_holes_zoneOutsideTheBounds_isDropped() {
        let holes = MessageOverlayPreviewTouch.holes(
            zones: [(attachmentId: "a1", frame: CGRect(x: 0, y: 400, width: 50, height: 50))],
            playable: ["a1"], in: CGRect(x: 0, y: 0, width: 300, height: 200))

        XCTAssertTrue(holes.isEmpty)
    }

    // MARK: - Un vocal se lance depuis l'aperçu quand la loi le laisse lire

    func test_mayPlayVoice_clearVoice_isTrue() {
        XCTAssertTrue(MessageOverlayPreviewTouch.mayPlayVoice(attachmentId: "a1", in: message([voice()])))
    }

    func test_mayPlayVoice_viewOnceMessage_isFalse() {
        XCTAssertFalse(MessageOverlayPreviewTouch.mayPlayVoice(attachmentId: "a1", in: message([voice()], viewOnce: true)))
    }

    func test_mayPlayVoice_blurredPiece_isTrue() {
        XCTAssertTrue(MessageOverlayPreviewTouch.mayPlayVoice(attachmentId: "a1", in: message([voice(isBlurred: true)])))
    }

    func test_mayPlayVoice_video_isNotAVoice() {
        XCTAssertFalse(MessageOverlayPreviewTouch.mayPlayVoice(attachmentId: "v1", in: message([video()])))
    }

    func test_mayPlayVoice_unknownPiece_isFalse() {
        XCTAssertFalse(MessageOverlayPreviewTouch.mayPlayVoice(attachmentId: "zz", in: message([voice()])))
    }

    // MARK: - La fermeture n'arrête que ce que l'aperçu a lancé

    func test_stopsOnClose_trackLaunchedByThePreview_stillPlaying_stops() {
        XCTAssertTrue(MessageOverlayPreviewTouch.stopsOnClose(previewPlayedAttachmentId: "a1", activeAttachmentId: "a1"))
    }

    func test_stopsOnClose_nothingLaunchedByThePreview_keepsTheThreadPlayback() {
        XCTAssertFalse(MessageOverlayPreviewTouch.stopsOnClose(previewPlayedAttachmentId: nil, activeAttachmentId: "a1"))
    }

    func test_stopsOnClose_anotherTrackNowPlaying_keepsIt() {
        XCTAssertFalse(MessageOverlayPreviewTouch.stopsOnClose(previewPlayedAttachmentId: "a1", activeAttachmentId: "a2"))
    }

    func test_stopsOnClose_coordinatorIdle_doesNothing() {
        XCTAssertFalse(MessageOverlayPreviewTouch.stopsOnClose(previewPlayedAttachmentId: "a1", activeAttachmentId: nil))
    }

    // MARK: - La bulle se SOULÈVE de sa cellule, elle ne surgit pas en fondu

    func test_previewOpacity_fromItsCell_isOpaqueBeforeTheEntrance() {
        XCTAssertEqual(MessageOverlayMenu.previewOpacity(isVisible: false, hasSourceFrame: true, reduceMotion: false), 1,
                       "la cellule se cache dès l'ouverture : la bulle doit déjà être là, posée sur elle, sinon le message clignote")
    }

    func test_previewOpacity_fromItsCell_staysOpaqueWhileItReturns() {
        XCTAssertEqual(MessageOverlayMenu.previewOpacity(isVisible: true, hasSourceFrame: true, reduceMotion: false), 1)
    }

    func test_previewOpacity_withoutACell_orUnderReduceMotion_fades() {
        XCTAssertEqual(MessageOverlayMenu.previewOpacity(isVisible: false, hasSourceFrame: false, reduceMotion: false), 0)
        XCTAssertEqual(MessageOverlayMenu.previewOpacity(isVisible: false, hasSourceFrame: true, reduceMotion: true), 0,
                       "sous Réduire les animations, tout est à sa place : seule l'opacité s'anime")
        XCTAssertEqual(MessageOverlayMenu.previewOpacity(isVisible: true, hasSourceFrame: false, reduceMotion: true), 1)
    }

    func test_overlay_paintsThePreviewWithTheLiftOpacity() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/MessageOverlayMenu.swift"))
        XCTAssertTrue(source.contains(".opacity(Self.previewOpacity(isVisible: isVisible, hasSourceFrame: hasSourceFrame, reduceMotion: reduceMotion))"),
                      "l'aperçu se peint par la loi du soulèvement, jamais par un fondu nu")
    }
}

/// **En Bulles, tout aperçu d'appui long garde les proportions des pièces**
/// (#8018, suivi de #8009). L'aperçu rendait, par un second chemin, la grille
/// de la bulle : des cases à hauteur fixe où chaque image est rognée. Un
/// témoin par chemin : une pièce seule suit son ratio (`BubbleSoloImageFrame`),
/// plusieurs visuels passent au carrousel d'aperçu (#18824), dont chaque page
/// tient ENTIÈRE dans la hauteur du pager — jamais la grille rognée.
@MainActor
final class BubblesLongPressPreviewAspectTests: XCTestCase {

    private func photo(_ id: String, _ width: Int?, _ height: Int?) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "\(id).jpg", mimeType: "image/jpeg",
                          fileUrl: "https://cdn/\(id).jpg", width: width, height: height)
    }

    private func video(_ id: String, _ width: Int, _ height: Int) -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "\(id).mp4", mimeType: "video/mp4",
                          fileUrl: "https://cdn/\(id).mp4", width: width, height: height)
    }

    private func voice() -> MessageAttachment {
        MessageAttachment(id: "a1", messageId: "m1", fileName: "v.m4a", mimeType: "audio/mp4", fileUrl: "https://cdn/v.m4a")
    }

    private func document() -> MessageAttachment {
        MessageAttachment(id: "d1", messageId: "m1", fileName: "c.pdf", mimeType: "application/pdf", fileUrl: "https://cdn/c.pdf")
    }

    private func message(_ attachments: [MessageAttachment], replyTo: String? = nil, blurred: Bool = false) -> Message {
        var message = Message(id: "m1", conversationId: "c1", senderId: "u2", content: "",
                              replyToId: replyTo, attachments: attachments, senderName: "Minjun")
        message.isBlurred = blurred
        return message
    }

    private var portrait: MessageAttachment { photo("p1", 1080, 1920) }
    private var landscape: MessageAttachment { photo("p2", 1920, 1080) }
    private var square: MessageAttachment { photo("p3", 1000, 1000) }

    // MARK: - Les chemins de l'aperçu en Bulles

    /// Grille de 2, de 3, de 5 et plus, visuels mêlés à un vocal ou à un
    /// fichier (`.mixed`), réponse visuelle, message flouté (levé à l'aperçu,
    /// #18856) : chacun de ces chemins rendait la grille rognée ; tous passent
    /// au carrousel.
    func test_everyMultiVisualPath_inBubbles_presentsTheCarousel_neverTheCroppedGrid() {
        let paths: [(String, Message)] = [
            ("grille de 2", message([portrait, landscape])),
            ("grille de 3", message([portrait, landscape, square])),
            ("grille de 5", message([portrait, landscape, square, photo("p4", 800, 600), photo("p5", 600, 800)])),
            ("photo + vidéo", message([portrait, video("v1", 1920, 1080)])),
            ("mixte vocal", message([portrait, landscape, voice()])),
            ("mixte fichier", message([portrait, landscape, document()])),
            ("réponse visuelle", message([portrait, landscape], replyTo: "m0")),
            ("flouté", message([portrait, landscape], blurred: true))
        ]
        for (name, message) in paths {
            let touch = MessageOverlayPreviewTouch.resolve(message: message, readingMode: .bubbles)
            XCTAssertEqual(touch.kind, .bubble, name)
            XCTAssertTrue(touch.scrollsCarousel, "\(name) : le carrousel d'aperçu, pas la grille rognée")
        }
    }

    /// Une pièce SEULE (au besoin à côté d'un vocal ou d'un fichier) n'est pas
    /// un carrousel : sa case suit son ratio.
    func test_soloVisualPath_inBubbles_keepsItsRatio() {
        for (name, message) in [("seule", message([portrait])), ("seule + vocal", message([landscape, voice()]))] {
            XCTAssertFalse(MessageOverlayPreviewTouch.resolve(message: message, readingMode: .bubbles).scrollsCarousel, name)
        }
        for piece in [portrait, landscape, square] {
            let frame = BubbleSoloImageFrame.size(width: piece.width, height: piece.height, maxWidth: 300)
            XCTAssertEqual(frame.width / frame.height, OverlayPreviewMediaLayout.aspectRatio(of: piece), accuracy: 0.01, piece.id)
        }
    }

    // MARK: - Chaque page du carrousel tient ENTIÈRE

    func test_pagerHeight_holdsEveryPageWhole_atItsOwnRatio() {
        let items = [portrait, landscape, square, video("v1", 1920, 1080)]
        let width: CGFloat = 280
        let height = BubbleCarouselView.pagerHeight(items: items, width: width)
        for piece in items {
            let ratio = OverlayPreviewMediaLayout.aspectRatio(of: piece)
            XCTAssertLessThanOrEqual(width / ratio, height + 0.5, "\(piece.id) : la page tient sans rognage")
        }
        XCTAssertEqual(height, width * 1920 / 1080, accuracy: 0.5, "le portrait le plus haut fixe la hauteur")
    }

    func test_pagerHeight_withoutAnyPiece_fallsBackToTheSceneShape() {
        XCTAssertEqual(BubbleCarouselView.pagerHeight(items: [], width: 200), 200 * SceneShape.aspect, accuracy: 0.5)
    }

    // MARK: - Câblage : l'aperçu prend le carrousel, le carrousel ajuste

    func test_wiring_previewTakesTheCarousel_beforeTheGrid_andItsPagesFit() throws {
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ThemedMessageBubble.swift"))
        XCTAssertTrue(bubble.contains("showCarousel: previewShowsCarousel ? .constant(true) : $showCarousel"), "la bulle d'aperçu ouvre le carrousel")
        XCTAssertTrue(bubble.contains("MessageOverlayPreviewTouch.presentsCarousel(message)"), "par la loi qui perce le masque")

        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout.swift"))
        let carousel = try XCTUnwrap(layout.range(of: "if showCarousel {"))
        let reply = try XCTUnwrap(layout.range(of: "content.visualHostsReply, let reply"))
        let grid = try XCTUnwrap(layout.range(of: "visualMediaGrid\n"))
        XCTAssertLessThan(carousel.lowerBound, reply.lowerBound, "le carrousel passe avant la réponse visuelle")
        XCTAssertLessThan(carousel.lowerBound, grid.lowerBound, "le carrousel passe avant la grille")

        let pager = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleCarouselView.swift"))
        XCTAssertTrue(pager.contains("Self.pagerHeight(items: items, width: containerWidth)"), "la hauteur du pager suit la loi testée")
        XCTAssertTrue(pager.contains(".aspectRatio(contentMode: .fit)"), "une page d'image s'ajuste, elle n'est pas rognée")
        XCTAssertFalse(pager.contains(".aspectRatio(contentMode: .fill)"), "aucune page ne se remplit en rognant")
    }
}
