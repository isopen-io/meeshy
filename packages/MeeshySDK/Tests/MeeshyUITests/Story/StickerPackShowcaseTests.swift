import XCTest
import MeeshySDK
@testable import MeeshyUI

/// La fiche d'un pack de stickers lit la même chose, où qu'on la demande (#23105).
@MainActor
final class StickerPackShowcaseTests: XCTestCase {

    private let packs = [StickerPack(slug: "ours", name: "Ours"), StickerPack(slug: "chats", name: "Chats")]

    func test_context_shopPacks_becomeTheRowsOfTheFiche() {
        let context = StickerPackShowcase.context(packs: packs, pending: ["chats"]) { _ in }

        XCTAssertEqual(context.rows.map(\.slug), ["ours", "chats"])
        XCTAssertEqual(context.row("ours")?.name, "Ours")
        XCTAssertEqual(context.pending, ["chats"])
    }

    func test_context_shopNotLoaded_hasNoRow() {
        let context = StickerPackShowcase.context(packs: nil, pending: []) { _ in }

        XCTAssertTrue(context.rows.isEmpty)
        XCTAssertNil(context.row("ours"))
    }

    func test_context_toggle_handsBackThePackOfThatSlug() {
        var toggled: [String] = []
        let context = StickerPackShowcase.context(packs: packs, pending: []) { toggled.append($0.slug) }

        context.onToggle("chats")
        context.onToggle("inconnu")

        XCTAssertEqual(toggled, ["chats"])
    }
}
