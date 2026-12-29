import XCTest
import CoreGraphics
@testable import MeeshyUI
@testable import MeeshySDK

/// #25084, #26805, #26806 — ce qu'une scène lue laisse ouvrir, et où.
@MainActor
final class SceneOpeningsTests: XCTestCase {

    private static let postId = "66f0c0ffee0000000000c0de"

    private func effects() -> StoryEffects {
        var mention = StoryTextObject(id: "mention", text: "@amani")
        mention.referenceUserId = "u-amani"
        let card = SceneContentRef(postId: Self.postId, type: .reel)
        let glyph = "\u{1F517}"
        return StoryEffects(
            stickerObjects: [
                StorySticker(id: "card", emoji: glyph, templateId: StickerTemplateCatalog.ID.linkCard,
                             slots: card.slots(origin: "https://meeshy.me")),
                StorySticker(id: "pill", emoji: glyph, templateId: StickerTemplateCatalog.ID.linkPill,
                             slots: card.slots(origin: "https://meeshy.me")),
                StorySticker(id: "link", emoji: glyph, templateId: StickerTemplateCatalog.ID.linkCard,
                             slots: [SceneLink.urlSlot: "https://example.org"]),
                StorySticker(id: "trap", emoji: glyph, templateId: StickerTemplateCatalog.ID.linkCard,
                             slots: [SceneLink.urlSlot: "javascript:alert(1)"]),
                StorySticker(id: "emoji", emoji: "🔥"),
            ],
            textObjects: [mention, StoryTextObject(id: "phrase", text: "Bonjour")])
    }

    func test_init_sortsEachObjectWhereItOpens() {
        let openings = SceneOpenings(effects: effects())
        XCTAssertEqual(openings.cards.map(\.id), ["card"])
        XCTAssertEqual(openings.cards.first?.publication, SceneContentRef(postId: Self.postId, type: .reel))
        XCTAssertEqual(openings.links.map(\.id), ["pill", "link"], "une carte passée en pastille est un lien")
        XCTAssertEqual(openings.mentions.map(\.userId), ["u-amani"])
        XCTAssertTrue(openings.locations.isEmpty)
        XCTAssertFalse(openings.isEmpty)
    }

    /// Le document qui voyage dit la même chose que les effets qui l'ont écrit.
    func test_init_document_findsTheSameObjects() throws {
        let document = CanvasV3(migrating: effects(), keeping: nil)
        let openings = try XCTUnwrap(SceneOpenings(document: document, sceneIndex: 0))
        XCTAssertEqual(openings.cards.count, 1)
        XCTAssertEqual(openings.links.count, 2)
        XCTAssertEqual(openings.mentions.map(\.userId), ["u-amani"])
        XCTAssertNil(SceneOpenings(document: document, sceneIndex: 4))
    }

    func test_init_document_withNothingToOpen_isNil() {
        let plain = StoryEffects(stickerObjects: [StorySticker(id: "emoji", emoji: "🔥")],
                                 textObjects: [StoryTextObject(id: "phrase", text: "Bonjour")])
        XCTAssertNil(SceneOpenings(document: CanvasV3(migrating: plain, keeping: nil), sceneIndex: 0))
    }

    // MARK: - La mention

    func test_theMentionFrame_isCentredWhereTheBadgeIsDrawn_andFollowsItsScale() {
        let canvas = CGSize(width: 402, height: 715)
        var badge = StoryTextObject(id: "mention", text: "@amani", x: 0.5, y: 0.5)
        badge.referenceUserId = "u-amani"
        let small = StorySceneMentionFrame.frame(for: badge, canvasSize: canvas)
        badge.scale = 2
        let large = StorySceneMentionFrame.frame(for: badge, canvasSize: canvas)
        XCTAssertGreaterThan(small.width, 0)
        XCTAssertEqual(small.midX, 201, accuracy: 1)
        XCTAssertEqual(small.midY, 357.5, accuracy: 1)
        XCTAssertGreaterThan(large.width, small.width * 1.5)
        XCTAssertEqual(StorySceneMentionFrame.frame(for: badge, canvasSize: .zero), .zero)
    }

    func test_theHandle_isReadFromTheBadge_onlyWhenItStillIsOne() {
        func handle(_ text: String) -> String? {
            var badge = StoryTextObject(text: text)
            badge.referenceUserId = "u-amani"
            return StorySceneMentionFrame.mentions(in: [badge]).first?.handle
        }
        XCTAssertEqual(handle("@amani.d"), "amani.d")
        XCTAssertNil(handle("Ma sœur"))
        XCTAssertNil(handle("@"))
        XCTAssertNil(handle("@amani diallo"))
    }
}
