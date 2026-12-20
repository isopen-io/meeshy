import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #25072 — la feuille de stickers d'une SCÈNE pose des liens ; celle de la
/// conversation et celle des commentaires non.
@MainActor
final class SceneLinkStickerWiringTests: XCTestCase {

    func test_theSceneSheet_posesSceneLinks() throws {
        let wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in })
        XCTAssertEqual(try XCTUnwrap(wiring.stickers).posesSceneLinks, true)
    }

    func test_aConversationSheet_doesNotPoseSceneLinks() {
        XCTAssertFalse(StickerSheetDestination(diesCut: true, leadsToVitrine: true, onChoice: { _ in }).posesSceneLinks)
    }

    /// Le tiroir du (+) relaie la destination : il ne doit pas perdre le lien en chemin.
    func test_theDrawerPage_keepsTheSceneLinks() throws {
        let destination = try XCTUnwrap(ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }).stickers)
        let page = ComposerDrawerStickerPage(destination: destination, accentColor: "6366F1",
                                             onPicked: {}, onClose: {})
        XCTAssertTrue(page.servedDestination.posesSceneLinks)
    }

    /// VoiceOver nomme un lien par le titre de sa page, sinon par son hôte.
    func test_theReaderLabel_isTheTitle_elseTheHost() throws {
        let url = try XCTUnwrap(URL(string: "https://www.meeshy.me/p/1"))
        let titré = StorySceneLinkFrame.Posed(
            sticker: StorySticker(emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkCard,
                                  slots: SceneLink.slots(url: url, title: "Meeshy")),
            url: url)
        XCTAssertEqual(StorySceneLinkReaderTapOverlay.label(for: titré), "Meeshy")
        let nu = StorySceneLinkFrame.Posed(
            sticker: StorySticker(emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkPill,
                                  slots: SceneLink.slots(url: url, title: nil)),
            url: url)
        XCTAssertEqual(StorySceneLinkReaderTapOverlay.label(for: nu), "meeshy.me")
    }
}
