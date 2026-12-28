import XCTest
@testable import MeeshyUI

/// #26168 — la bande posée sur le fil, sous le clavier : elle cache les mots et ravive les couleurs.
final class MeeshyKeyboardUnderlayTests: XCTestCase {

    private typealias Recipe = MeeshyKeyboardUnderlayRecipe

    func test_isShown_onlyUnderAKeyboard() {
        XCTAssertTrue(Recipe.isShown(cover: 336, reduceTransparency: false))
        XCTAssertFalse(Recipe.isShown(cover: 0, reduceTransparency: false))
    }

    func test_isShown_reduceTransparency_isGone() {
        XCTAssertFalse(Recipe.isShown(cover: 336, reduceTransparency: true))
    }

    /// Vu image par image : bande et clavier ne bougent pas ensemble, elle ne se montre donc qu'une fois lui posé.
    func test_fade_waitsForTheKeyboardAndLeavesBeforeIt() {
        XCTAssertNil(Recipe.fade(isShown: false))
        XCTAssertNotNil(Recipe.fade(isShown: true))
        XCTAssertGreaterThanOrEqual(Recipe.settleDelay, 0.35)
    }

    /// `colorBurn` : 1 − (1 − fond) / gris. `colorDodge` : fond / (1 − gris). Les deux multiplient l'écart au fond du
    /// thème par le même gain, donc le clair et le sombre se ravivent autant.
    func test_gainWhite_amplifiesTheContentAlikeInLightAndDark() {
        let offset = 0.1
        let burnt = 1 - offset / Recipe.gainWhite(isDark: false)
        let dodged = offset / (1 - Recipe.gainWhite(isDark: true))
        XCTAssertEqual(1 - burnt, offset * Recipe.contrastGain, accuracy: 0.0001)
        XCTAssertEqual(dodged, offset * Recipe.contrastGain, accuracy: 0.0001)
        XCTAssertGreaterThan(Recipe.contrastGain, 1)
    }
}
