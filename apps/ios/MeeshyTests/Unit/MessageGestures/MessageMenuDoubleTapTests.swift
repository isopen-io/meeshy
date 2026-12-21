import XCTest
@testable import Meeshy

/// #25118 — bêta allumée, tenir une bulle y répond : le MENU Meeshy s'ouvre au
/// double toucher (bulle ou pièce) et par les actions VoiceOver qui le nomment.
/// Ces gestes rejoignent le chemin unique de l'appui long en déclarant leur
/// intention, et l'aiguillage ouvre alors le menu quoi que dise la bêta.
@MainActor
final class MessageMenuDoubleTapTests: XCTestCase {

    private let both = MessageLongPressRoute.Offer(canReply: true, canReact: true)

    // MARK: - La loi : une demande de menu ouvre le menu

    func test_resolve_menuIntent_opensTheMenu_betaOn() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: both, piece: nil, intent: .menu), .overlayMenu)
    }

    func test_resolve_menuIntent_opensTheMenu_betaOff() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: false, offer: both, piece: "p1", intent: .menu), .overlayMenu)
    }

    func test_resolve_holdIntent_stillReplies_betaOn() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: both, piece: nil, intent: .hold),
                       .reply(pieceId: nil, withReactionBar: true))
    }

    // MARK: - L'intention ne vit que le temps de l'appel

    func test_intent_isHoldByDefault() {
        XCTAssertEqual(MessagePressIntent.current, .hold)
    }

    func test_asMenu_declaresTheMenuDuringTheCall_thenRestoresHold() {
        var seen: MessagePressIntent?
        MessagePressIntent.asMenu { seen = MessagePressIntent.current }
        XCTAssertEqual(seen, .menu)
        XCTAssertEqual(MessagePressIntent.current, .hold)
    }

    func test_asMenu_nested_restoresTheOuterIntent() {
        var inner: MessagePressIntent?
        var afterInner: MessagePressIntent?
        MessagePressIntent.asMenu {
            MessagePressIntent.asMenu { inner = MessagePressIntent.current }
            afterInner = MessagePressIntent.current
        }
        XCTAssertEqual(inner, .menu)
        XCTAssertEqual(afterInner, .menu)
        XCTAssertEqual(MessagePressIntent.current, .hold)
    }

    // MARK: - L'aiguillage lit l'intention

    private func dispatcher(beta: Bool, log: @escaping (String) -> Void) -> MessageLongPressDispatcher {
        MessageLongPressDispatcher(
            betaEnabled: { beta },
            offer: { _ in MessageLongPressRoute.Offer(canReply: true, canReact: true) },
            presentMenu: { _, _, _, _ in log("menu") },
            reply: { _, _ in log("reply") },
            openReactionBar: { _, _, _ in log("bar") }
        )
    }

    private func message() -> Message {
        Message(id: "m1", conversationId: "c1", content: "Salut")
    }

    func test_dispatcher_holdWithBeta_replies() {
        var log: [String] = []
        dispatcher(beta: true) { log.append($0) }.handle(message(), cellFrame: nil, pieceId: nil, riverFace: nil)
        XCTAssertEqual(log, ["reply", "bar"])
    }

    func test_dispatcher_menuWithBeta_opensTheMenu() {
        var log: [String] = []
        let sut = dispatcher(beta: true) { log.append($0) }
        MessagePressIntent.asMenu { sut.handle(message(), cellFrame: nil, pieceId: nil, riverFace: nil) }
        XCTAssertEqual(log, ["menu"])
    }

    // MARK: - La tuile garde ou rend le double toucher

    func test_tile_betaOff_keepsTheDoubleTap() {
        XCTAssertTrue(QuickReactionDoubleTap.claimsDoubleTap(betaEnabled: false, piece: nil))
    }

    func test_tile_betaOn_withAPiece_keepsTheDoubleTapForThePieceMenu() {
        XCTAssertTrue(QuickReactionDoubleTap.claimsDoubleTap(betaEnabled: true, piece: "p1"))
    }

    func test_tile_betaOn_withoutAPiece_givesTheDoubleTapToTheRow() {
        XCTAssertFalse(QuickReactionDoubleTap.claimsDoubleTap(betaEnabled: true, piece: nil))
    }

    // MARK: - Le câblage

    private func source(_ path: String) throws -> String {
        try AppSourceGuard.unit("Meeshy/Features/Main/Views/" + path)
    }

    func test_doubleTap_opensTheMeeshyMenu_whenTheBetaIsOn() throws {
        let container = try source("BubbleSwipeContainer.swift")
        XCTAssertTrue(container.contains("meeshyMenu: MessageGestureBetaFlag.isOn ? onMenu : nil"),
                      "bêta allumée, le double toucher de la rangée ouvre le menu Meeshy")
        let bridge = try source("NativeMessageEditMenu.swift")
        XCTAssertTrue(bridge.contains("if let meeshyMenu { return meeshyMenu() }"),
                      "le menu Meeshy passe AVANT le menu système")
        let rows = try source("MessageListViewController+Rows.swift")
        XCTAssertTrue(rows.contains("onMenu: { MessagePressIntent.openMenu { handlers.longPress(messageId) } }"),
                      "le menu rejoint le chemin de l'appui long, qui calcule le cadre et pose les gardes")
    }

    func test_voiceOverActions_thatNameTheMenu_openTheMenu() throws {
        let container = try source("BubbleSwipeContainer.swift")
        XCTAssertTrue(container.contains("(onMenu ?? onLongPress)()"), "« Actions du message » ouvre le menu, pas une réponse")
        let piece = try source("Bubble/MessagePieceLongPress.swift")
        XCTAssertTrue(piece.contains("MessagePressIntent.openMenu { open(attachmentId) }"), "« Options de cette pièce » ouvre le menu de la pièce")
        let river = try AppSourceGuard.unit("Meeshy/Features/River/View/RiverBubbleView.swift")
        XCTAssertTrue(river.contains("MessagePressIntent.openMenu { onLongPress(content.bubble.messageId) }"),
                      "la Rivière nomme le même menu")
    }
}
