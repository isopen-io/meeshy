import XCTest
import UIKit
@testable import MeeshyUI
@testable import MeeshySDK

/// #26804, #26805 — sur la scène, le double toucher d'un lien ou d'une mention
/// donne sa forme suivante ; tout autre objet s'édite, comme avant.
@MainActor
final class StoryCanvasRestyleTests: XCTestCase {

    private func canvas() -> StoryCanvasUIView {
        var mention = StoryTextObject(id: "mention", text: "@amani")
        mention.referenceUserId = "u-amani"
        mention.applyMentionLook(SceneMentionVariant.ordered[0].look)
        let effects = StoryEffects(
            stickerObjects: [StorySticker(id: "link", emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkCard,
                                          slots: [SceneLink.urlSlot: "https://example.org", SceneLink.hostSlot: "example.org"])],
            textObjects: [mention, StoryTextObject(id: "phrase", text: "Bonjour", y: 0.2)])
        let view = StoryCanvasUIView(slide: StorySlide(id: "s", effects: effects, duration: 6, order: 0), mode: .edit)
        view.frame = CGRect(x: 0, y: 0, width: 360, height: 640)
        view.layoutIfNeeded()
        return view
    }

    func test_doubleTap_aLink_takesItsNextForm_once() {
        let view = canvas()
        var edited: [String] = []
        var written: [StorySlide] = []
        view.onItemDoubleTapped = { id, _ in edited.append(id) }
        view.onItemModified = { written.append($0) }
        view.performDoubleTapForTesting(targetId: "link")
        XCTAssertEqual(written.count, 1, "une écriture, donc une annulation")
        XCTAssertEqual(written.first?.effects.stickerObjects?.first?.templateId, SceneLinkStyle.ordered[1])
        XCTAssertTrue(edited.isEmpty)
    }

    func test_doubleTap_aMention_takesItsNextVariant() {
        let view = canvas()
        var edited: [String] = []
        view.onItemDoubleTapped = { id, _ in edited.append(id) }
        view.performDoubleTapForTesting(targetId: "mention")
        let look = view.slide.effects.textObjects.first { $0.id == "mention" }?.mentionLook
        XCTAssertEqual(look.flatMap(SceneMentionVariant.of)?.id, SceneMentionVariant.ordered[1].id)
        XCTAssertTrue(edited.isEmpty)
    }

    func test_doubleTap_aSentence_stillEditsIt() {
        let view = canvas()
        var edited: [String] = []
        var writes = 0
        view.onItemDoubleTapped = { id, _ in edited.append(id) }
        view.onItemModified = { _ in writes += 1 }
        view.performDoubleTapForTesting(targetId: "phrase")
        XCTAssertEqual(edited, ["phrase"])
        XCTAssertEqual(writes, 0)
    }
}
