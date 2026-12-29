import XCTest
import CoreGraphics
@testable import MeeshyUI
@testable import MeeshySDK

/// #25072 — la palette pose un lien sur la scène d'un post, d'un réel ou
/// d'une story, et une carte de lieu comme un sticker.
@MainActor
final class StickerSceneLinkPaletteTests: XCTestCase {

    // MARK: - La famille LIEN n'existe que là où l'hôte sait la servir

    func test_theLinkFamily_isAbsentWithoutAPreviewProvider() {
        XCTAssertFalse(StickerPaletteTab.offered(hasLibrary: true, hasNearbyPlaces: true).contains(.link),
                       "la conversation n'injecte aucun aperçu de lien : la famille est absente (loi 4)")
    }

    func test_theLinkFamily_isOfferedOnAScene_rightAfterText() {
        let scène = StickerPaletteTab.offered(hasLibrary: true, hasNearbyPlaces: true, hasSceneLinks: true)
        XCTAssertTrue(scène.contains(.link))
        XCTAssertEqual(StickerPaletteTab.link.templateFamily, .link)
        XCTAssertEqual(StickerPaletteTab.link.symbolName, "link")
        let normal = StickerFlatChip.families(of: .normal, offered: scène)
        XCTAssertTrue(normal.contains(.link), "le lien se pose depuis la puce Normal, sous sa propre section")
        XCTAssertEqual(StickerFlatChip.unreachable(among: scène), [])
    }

    /// Le lien garde sa section même quand le pack des gabarits est installé :
    /// il a une adresse à saisir, comme le texte a ses mots.
    func test_theLinkFamily_isNeverReplacedByTheTemplatesPack() {
        XCTAssertFalse(StickerTemplatesPack.isFrozenDecoration(.link))
        XCTAssertTrue(StickerTemplatesPack.isFrozenDecoration(.love), "le contraste : une décoration figée cède au pack")
    }

    // MARK: - La mention, à côté du lien (#26805)

    func test_theMentionTab_isOfferedOnlyWhereTheHostCanPinSomeone() {
        XCTAssertFalse(StickerPaletteTab.offered(hasLibrary: true, hasNearbyPlaces: true, hasSceneLinks: true)
            .contains(.mention), "une conversation n'épingle personne sur un sticker")
        let scène = StickerPaletteTab.offered(hasLibrary: true, hasNearbyPlaces: true, hasSceneLinks: true,
                                              hasSceneMentions: true)
        XCTAssertTrue(scène.contains(.mention))
        XCTAssertTrue(StickerFlatChip.families(of: .normal, offered: scène).contains(.mention))
        XCTAssertEqual(StickerFlatChip.unreachable(among: scène), [])
    }

    func test_theLinkTab_hasATitle() {
        XCTAssertFalse(StickerPickerView.tabTitle(.link).isEmpty)
    }

    // MARK: - La phrase de VoiceOver ne lit pas l'adresse

    func test_theLinkLabel_saysTheTitleAndTheHost_neverTheRawAddress() throws {
        let gabarit = try XCTUnwrap(StickerTemplateCatalog.template(id: StickerTemplateCatalog.ID.linkCard))
        let phrase = StickerPickerView.accessibilityLabel(
            for: gabarit,
            slots: [SceneLink.urlSlot: "https://meeshy.me/p/1?token=x",
                    SceneLink.titleSlot: "Meeshy", SceneLink.hostSlot: "meeshy.me"])
        XCTAssertTrue(phrase.contains("Meeshy") && phrase.contains("meeshy.me"), phrase)
        XCTAssertFalse(phrase.contains("token"), phrase)
    }

    // MARK: - Les six formes de lien et la carte de lieu se dessinent

    func test_theNewTemplates_drawSomething() {
        let géométrie = CanvasGeometry(renderSize: CGSize(width: 402, height: 715))
        let lien = [SceneLink.urlSlot: "https://meeshy.me", SceneLink.titleSlot: "Meeshy", SceneLink.hostSlot: "meeshy.me"]
        for id in SceneLinkStyle.ordered {
            let taille = StickerTemplateRenderer.measuredSize(
                templateID: id, slots: lien,
                metrics: .sticker(geometry: géométrie, baseSize: 140, scale: 1))
            XCTAssertGreaterThan(taille?.width ?? 0, 0, id)
            XCTAssertGreaterThan(taille?.height ?? 0, 0, id)
        }
        let lieu = StickerSlotFiller.placeSlots(for: SharedPlace(latitude: 48.86, longitude: 2.35,
                                                                 name: "Le Marais", address: "Paris"))
        let carte = StickerTemplateRenderer.measuredSize(
            templateID: StickerTemplateCatalog.ID.locationCard, slots: lieu,
            metrics: .location(geometry: géométrie, scale: 1))
        XCTAssertGreaterThan(carte?.width ?? 0, 0)
        XCTAssertEqual(StoryLocationLayer.resolvedTemplateID(StickerTemplateCatalog.ID.locationCard),
                       StickerTemplateCatalog.ID.locationCard, "la scène dessine la carte, pas la pastille")
    }

    // MARK: - Ce que le reader rend touchable

    func test_theReader_onlyTouchesSafeLinks() {
        let sûr = StorySticker(id: "a", emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkCard,
                               slots: [SceneLink.urlSlot: "https://meeshy.me/p/1", SceneLink.hostSlot: "meeshy.me"])
        let piégé = StorySticker(id: "b", emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkPill,
                                 slots: [SceneLink.urlSlot: "javascript:alert(1)"])
        let ordinaire = StorySticker(id: "c", emoji: "🔥")
        XCTAssertEqual(StorySceneLinkFrame.links(in: [sûr, piégé, ordinaire]).map(\.id), ["a"])
    }

    func test_theTouchFrame_isCentredWhereTheLinkIsDrawn() {
        let lien = StorySticker(id: "a", emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkPill,
                                slots: [SceneLink.urlSlot: "https://meeshy.me", SceneLink.hostSlot: "meeshy.me"],
                                x: 0.5, y: 0.5)
        let toile = CGSize(width: 402, height: 715)
        let cadre = StorySceneLinkFrame.frame(for: lien, canvasSize: toile)
        let géométrie = CanvasGeometry(renderSize: toile)
        let centre = géométrie.render(CGPoint(x: géométrie.designLength(forNormalized: 0.5),
                                              y: géométrie.designHeightLength(forNormalized: 0.5)))
        XCTAssertGreaterThan(cadre.width, 0)
        XCTAssertEqual(cadre.midX, centre.x, accuracy: 0.5)
        XCTAssertEqual(cadre.midY, centre.y, accuracy: 0.5)
    }
}
