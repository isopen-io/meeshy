import XCTest
@testable import MeeshyUI

/// #25182 — retour porteur : « faire en sorte que le scroll des emoji reste à
/// l'intérieur, avec [un fondu] aux extrémités ». La rangée défilante ne
/// fondait qu'à droite : à gauche, les emojis sortaient jusqu'au bord arrondi
/// de la pilule. Le fondu se pose désormais aux DEUX bords, sur une largeur en
/// points (le rembourrage de la rangée), pas en fraction de la largeur.
final class ReactionStripEdgeFadeTests: XCTestCase {

    func test_bothEdges_areFullyTransparent() {
        let stops = ReactionStripEdgeFade.stops(viewportWidth: 300, fadeWidth: 15)
        XCTAssertEqual(stops.first?.location, 0)
        XCTAssertEqual(stops.first?.opacity, 0)
        XCTAssertEqual(stops.last?.location, 1)
        XCTAssertEqual(stops.last?.opacity, 0)
    }

    func test_interior_isFullyOpaque_betweenTheTwoFades() {
        let stops = ReactionStripEdgeFade.stops(viewportWidth: 300, fadeWidth: 15)
        let opaque = stops.filter { $0.opacity == 1 }
        XCTAssertEqual(opaque.map(\.location), [0.05, 0.95])
    }

    func test_fadeIsSymmetric() {
        let stops = ReactionStripEdgeFade.stops(viewportWidth: 240, fadeWidth: 30)
        XCTAssertEqual(stops.map(\.opacity), [0, 1, 1, 0])
        XCTAssertEqual(stops[1].location, 1 - stops[2].location, accuracy: 0.0001)
    }

    func test_narrowViewport_neverCrossesTheTwoFades() {
        let stops = ReactionStripEdgeFade.stops(viewportWidth: 20, fadeWidth: 15)
        XCTAssertEqual(stops[1].location, 0.5)
        XCTAssertEqual(stops[2].location, 0.5)
    }

    func test_emptyViewport_isOpaqueRatherThanUndefined() {
        let stops = ReactionStripEdgeFade.stops(viewportWidth: 0, fadeWidth: 15)
        XCTAssertEqual(stops.map(\.opacity), [1, 1])
    }

    /// La pilule et le fondu ont la même largeur : au repos, le premier emoji
    /// commence où le fondu s'arrête et n'est donc pas atténué.
    func test_fadeWidth_isTheRowPadding() {
        XCTAssertEqual(ReactionStripEdgeFade.fadeWidth(scale: 1.5), 15)
    }
}
