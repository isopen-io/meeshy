import XCTest
import MeeshySDK
@testable import Meeshy

/// **#22421 — la carte d'un contenu repartagé n'est plus un carré** : la table des hauteurs, commune aux trois
/// clients pour une largeur de 280.
@MainActor
final class ContentLinkCardProportionsTests: XCTestCase {

    func test_layout_pinsTheSharedTable() {
        XCTAssertEqual(ContentLinkCardLayout.maxWidth, 280)
        XCTAssertEqual(ContentLinkCardLayout.mediaMaxHeight, 350)
        XCTAssertEqual(ContentLinkCardLayout.portraitMediaMaxHeight, 420)
        XCTAssertEqual(ContentLinkCardLayout.skeletonMediaHeight, 210)
    }

    func test_mediaHeight_aFourByFiveMediaShowsWhole() {
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: 4.0 / 5.0), 350, accuracy: 0.01)
    }

    func test_mediaHeight_aPortraitSceneIsCappedAt420() {
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: 9.0 / 16.0), 420, accuracy: 0.01)
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: ContentCard.portraitAspectRatio), 420, accuracy: 0.01)
    }

    func test_mediaHeight_widerMediaKeepTheirShape() {
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: 16.0 / 9.0), 157.5, accuracy: 0.01)
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: 4.0 / 3.0), 210, accuracy: 0.01)
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: 1), 280, accuracy: 0.01)
    }

    func test_mediaHeight_aTallNonPortraitMediaStopsAt350() {
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: 0.6), 350, accuracy: 0.01)
    }

    func test_mediaHeight_withoutAShape_takesTheCeilingOfItsFamily() {
        XCTAssertEqual(ContentLinkCardLayout.mediaHeight(aspectRatio: 0), 420, accuracy: 0.01)
    }

    func test_imagerFace_followsTheTable() {
        XCTAssertEqual(ContentLinkCardImagerFace.faceHeight, 350)
        XCTAssertEqual(ContentLinkCardImagerFace.soundFaceHeight, 280)
        XCTAssertEqual(ContentLinkCardImagerFace.textlessFaceHeight, 132)
    }

    func test_scene_readsItsHeightFromTheLayout_neverALiteral() throws {
        let visual = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardVisual.swift")

        XCTAssertTrue(visual.contains("ContentLinkCardLayout.mediaHeight(aspectRatio: ContentCard.portraitAspectRatio)"))
    }
}
