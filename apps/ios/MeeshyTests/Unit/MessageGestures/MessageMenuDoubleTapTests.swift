import XCTest
@testable import Meeshy

/// #25301 — tenir un message ouvre son menu Meeshy (la liste verticale et le
/// rail d'emojis), et deux touchers ouvrent ce même menu. Tenir ne met
/// jamais un message en réponse, en Debug comme en Release, et l'interrupteur
/// « Nouveaux gestes des messages » a quitté les Réglages.
@MainActor
final class MessageMenuDoubleTapTests: XCTestCase {

    private func message() -> Message {
        Message(id: "m1", conversationId: "c1", content: "Salut")
    }

    // MARK: - Tenir ouvre le menu, jamais une réponse

    private func dispatcher(log: @escaping (String) -> Void) -> MessageLongPressDispatcher {
        MessageLongPressDispatcher(presentMenu: { message, _, piece, _ in log("menu:\(message.id):\(piece ?? "-")") })
    }

    func test_handle_holdOnABubble_presentsTheMenu() {
        var log: [String] = []
        dispatcher { log.append($0) }.handle(message(), cellFrame: nil, pieceId: nil, riverFace: nil)
        XCTAssertEqual(log, ["menu:m1:-"])
    }

    func test_handle_holdOnATile_presentsTheMenuOfThePiece() {
        var log: [String] = []
        dispatcher { log.append($0) }.handle(message(), cellFrame: nil, pieceId: "p1", riverFace: nil)
        XCTAssertEqual(log, ["menu:m1:p1"])
    }

    private func appSource(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        return AppSourceGuard.stripComments(try String(contentsOf: root.appendingPathComponent(relative), encoding: .utf8))
    }

    func test_holdWiring_neverCitesTheMessage() throws {
        let gestures = try appSource("Meeshy/Features/Main/Views/ConversationView+MessageGestures.swift")
        XCTAssertFalse(gestures.contains("triggerReply"), "tenir ne pose plus de citation")
        XCTAssertFalse(gestures.contains("quickReactionArming"), "tenir n'arme plus la barre d'emojis seule")
        XCTAssertTrue(gestures.contains("presentMenu: { presentLongPressMenu(for: $0, cellFrame: $1, pieceId: $2, riverFace: $3) }"))
    }

    func test_holdKeyboard_alwaysYieldsBeforeTheMenu() throws {
        for path in ["Meeshy/Features/Main/Views/BubbleSwipeContainer.swift", "Meeshy/Features/River/View/RiverBubbleView.swift"] {
            let source = try appSource(path)
            XCTAssertFalse(source.contains("keyboardYields"), "\(path) : le clavier se baisse avant le menu, sans condition")
            XCTAssertTrue(source.contains("MessageMenuKeyboard.dismiss()"), path)
        }
    }

    // MARK: - L'interrupteur a disparu

    /// #25301 — plus aucun geste ne lisait l'interrupteur ; il a quitté les
    /// Réglages, et aucune source de l'app ne le nomme plus, commentaires compris.
    func test_gestureSwitch_isNamedNowhereInTheApp() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        let names = ["MessageGestureBetaFlag", "MEESHY_FLAG_MESSAGE_GESTURES", "meeshy.flag.message_gestures"]
        let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)
        var scanned = 0
        var namers: [String] = []
        while let url = enumerator?.nextObject() as? URL {
            guard url.pathExtension == "swift" else { continue }
            scanned += 1
            guard let text = try? String(contentsOf: url, encoding: .utf8),
                  names.contains(where: text.contains) else { continue }
            namers.append(url.lastPathComponent)
        }
        XCTAssertGreaterThan(scanned, 1_000, "le balayage lit bien les sources de l'app")
        XCTAssertEqual(namers, [], "plus aucun fichier ne nomme l'interrupteur des gestes")
    }

    // MARK: - Deux touchers ouvrent le menu

    func test_doubleTapOnTheRow_opensTheMeeshyMenu() throws {
        let container = try appSource("Meeshy/Features/Main/Views/BubbleSwipeContainer.swift")
        XCTAssertTrue(container.contains("actions: editMenuActions, meeshyMenu: onMenu)"),
                      "le double toucher de la rangée ouvre le menu Meeshy")
        let bridge = try appSource("Meeshy/Features/Main/Views/NativeMessageEditMenu.swift")
        XCTAssertTrue(bridge.contains("if let meeshyMenu { return meeshyMenu() }"))
        let rows = try appSource("Meeshy/Features/Main/Views/MessageListViewController+Rows.swift")
        XCTAssertTrue(rows.contains("onMenu: { MessagePressIntent.openMenu { handlers.longPress(messageId) } }"),
                      "le menu rejoint le chemin de l'appui long, qui calcule le cadre et pose les gardes")
    }

    func test_doubleTapOnATileWithItsPreview_keepsTheGestureForThePieceMenu() {
        XCTAssertTrue(QuickReactionDoubleTap.claimsDoubleTap(piece: "p1"))
    }

    func test_doubleTapOnATileWithoutItsPreview_givesTheGestureToTheRowMenu() {
        XCTAssertFalse(QuickReactionDoubleTap.claimsDoubleTap(piece: nil))
    }

    func test_openMenu_runsTheMenuRequest() {
        var ran = false
        MessagePressIntent.openMenu { ran = true }
        XCTAssertTrue(ran)
    }

    // MARK: - Les actions VoiceOver qui nomment le menu l'ouvrent

    func test_voiceOverActions_thatNameTheMenu_openTheMenu() throws {
        let container = try appSource("Meeshy/Features/Main/Views/BubbleSwipeContainer.swift")
        XCTAssertTrue(container.contains("(onMenu ?? onLongPress)()"), "« Actions du message » ouvre le menu")
        let piece = try appSource("Meeshy/Features/Main/Views/Bubble/MessagePieceLongPress.swift")
        XCTAssertTrue(piece.contains("MessagePressIntent.openMenu { open(attachmentId) }"), "« Options de cette pièce » ouvre le menu de la pièce")
        let river = try appSource("Meeshy/Features/River/View/RiverBubbleView.swift")
        XCTAssertTrue(river.contains("MessagePressIntent.openMenu { onLongPress(content.bubble.messageId) }"),
                      "la Rivière nomme le même menu")
    }
}
