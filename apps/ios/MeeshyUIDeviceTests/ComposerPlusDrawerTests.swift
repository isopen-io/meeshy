import XCTest

/// **Un toucher sur (+) ouvre le tiroir des pièces jointes, et le tiroir reste
/// ouvert pendant qu'on choisit** (#22110, demande expresse du porteur du
/// 2026-12-05). Sur la vraie barre, montée seule par `-MeeshyComposerBarPreview`
/// (aucun compte, aucune conversation touchée). Hors de tout gate (cible
/// `MeeshyUIDeviceTests`, scheme `MeeshyDeviceMetrics`) :
///
/// ```
/// xcodebuild test -project apps/ios/Meeshy.xcodeproj -scheme MeeshyDeviceMetrics \
///   -destination "platform=iOS Simulator,id=<udid>" \
///   -only-testing:MeeshyUIDeviceTests/ComposerPlusDrawerTests
/// ```
nonisolated final class ComposerPlusDrawerTests: XCTestCase {

    private let openLabel = "Ouvrir le menu des pièces jointes"
    private let drawerLabel = "Types de pièces jointes"

    private func launched() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-MeeshyComposerBarPreview",
                               "-AppleLanguages", "(fr)", "-AppleLocale", "fr_FR"]
        app.launch()
        XCTAssertTrue(plus(app).waitForExistence(timeout: 20), "l'aperçu de la barre est monté : \(app.debugDescription)")
        return app
    }

    private func plus(_ app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", openLabel)).firstMatch
    }

    private func drawer(_ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", drawerLabel)).firstMatch
    }

    func test_oneTapOnPlus_showsTheDrawer() {
        let app = launched()
        plus(app).tap()
        XCTAssertTrue(drawer(app).waitForExistence(timeout: 3), "un toucher sur (+) montre le tiroir : \(app.debugDescription)")
    }

    func test_oneTapOnPlus_fromTheRaisedKeyboard_showsTheDrawer() {
        let app = launched()
        app.textFields["Champ de message"].firstMatch.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "le clavier est levé")
        plus(app).tap()
        XCTAssertTrue(drawer(app).waitForExistence(timeout: 3), "depuis le clavier, un seul toucher montre le tiroir : \(app.debugDescription)")
    }

    func test_pickingAFile_keepsTheDrawerOpen_andPlusCountsIt() {
        let app = launched()
        plus(app).tap()
        XCTAssertTrue(drawer(app).waitForExistence(timeout: 3))
        let file = app.buttons["Fichier"].firstMatch
        XCTAssertTrue(file.waitForExistence(timeout: 3), "la tuile Fichier : \(app.debugDescription)")
        file.tap()
        file.tap()
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertTrue(drawer(app).exists, "le tiroir reste ouvert après le choix : \(app.debugDescription)")
        let counted = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "2 jointes")).firstMatch
        XCTAssertTrue(counted.waitForExistence(timeout: 3), "le (+) lit « 2 jointes » : \(app.debugDescription)")
    }
}
