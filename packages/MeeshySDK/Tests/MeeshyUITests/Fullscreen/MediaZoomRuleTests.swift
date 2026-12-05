import XCTest
import CoreGraphics
@testable import MeeshyUI

/// **Une loi de zoom pour toutes les images plein écran** (#21858, galerie-26).
///
/// La galerie cumulait ses pincements et zoomait à 2,5 au double tap ; l'image
/// plein écran du profil repartait de 1 à chaque pincement, n'avait pas de
/// double tap et remplaçait l'offset à chaque glissement. Même geste, deux
/// effets : la loi est désormais une seule valeur, jouable sans vue.
final class MediaZoomRuleTests: XCTestCase {

    private func zoomed(_ factor: CGFloat) -> MediaZoomState {
        MediaZoomState().pinching(factor).pinchEnded()
    }

    func test_identity_isUnzoomed_atRest() {
        let rest = MediaZoomState()
        XCTAssertEqual(rest.scale, 1)
        XCTAssertEqual(rest.offset, .zero)
        XCTAssertFalse(rest.isZoomed)
    }

    func test_pinchEnded_thenSecondPinch_cumulatesFromCommittedScale() {
        let second = zoomed(2).pinching(1.5)
        XCTAssertEqual(second.scale, 3, accuracy: 0.0001,
                       "un second pincement repart de l'échelle acquise, pas de 1")
    }

    func test_firstPinch_inProgress_isTransformed_butNotYetZoomed() {
        let pinching = MediaZoomState().pinching(1.8)
        XCTAssertTrue(pinching.isTransformed, "le pincement en cours a pris le doigt")
        XCTAssertFalse(pinching.isZoomed, "le panoramique ne s'arme qu'au zoom acquis")
    }

    func test_pinching_isClampedBetweenOneAndMax() {
        XCTAssertEqual(MediaZoomState().pinching(0.2).scale, 1)
        XCTAssertEqual(MediaZoomState().pinching(40).scale, MediaZoomRule.maxScale)
    }

    func test_pinchEnded_backToOne_recentersTheImage() {
        let panned = zoomed(2).panning(CGSize(width: 40, height: 10)).panEnded()
        let back = panned.pinching(0.1).pinchEnded()
        XCTAssertEqual(back.scale, 1)
        XCTAssertEqual(back.offset, .zero)
        XCTAssertFalse(back.isZoomed)
    }

    func test_panning_cumulatesAcrossGestures() {
        let first = zoomed(2).panning(CGSize(width: 10, height: 0)).panEnded()
        let second = first.panning(CGSize(width: 5, height: 7))
        XCTAssertEqual(second.offset, CGSize(width: 15, height: 7),
                       "le panoramique part de l'offset acquis, il ne le remplace pas")
    }

    func test_doubleTap_atRest_zoomsToDoubleTapScale() {
        let tapped = MediaZoomState().doubleTapped()
        XCTAssertEqual(tapped.scale, MediaZoomRule.doubleTapScale)
        XCTAssertEqual(MediaZoomRule.doubleTapScale, 2.5)
        XCTAssertTrue(tapped.isZoomed)
    }

    func test_doubleTap_whenZoomed_returnsToRest() {
        let tapped = zoomed(3).panning(CGSize(width: 20, height: 20)).panEnded().doubleTapped()
        XCTAssertEqual(tapped, MediaZoomState())
    }

    func test_maxScale_isFive_forEveryViewer() {
        XCTAssertEqual(MediaZoomRule.maxScale, 5)
    }
}
