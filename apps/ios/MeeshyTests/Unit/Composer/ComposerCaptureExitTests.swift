import SwiftUI
import XCTest
@testable import Meeshy

/// **La croix du viseur dit où l'on revient, et cela dépend de l'hôte** (#22114).
/// Ouverte depuis une conversation, il n'y a pas de scène : elle ferme la caméra.
@MainActor
final class ComposerCaptureExitTests: XCTestCase {

    private static let languages = ["fr", "en", "es", "de", "it", "pt-BR", "ar"]

    private func table(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(Bundle.main.path(forResource: language, ofType: "lproj"),
                                 "le catalogue n'a pas de table « \(language) »")
        return try XCTUnwrap(Bundle(path: path))
    }

    func test_exitKey_dependsOnTheHost() {
        XCTAssertEqual(ComposerCaptureExit.backToScene.labelKey, "composer.camera.disarm")
        XCTAssertEqual(ComposerCaptureExit.closeCamera.labelKey, "composer.camera.close")
    }

    func test_withoutAHost_theViewfinderGoesBackToTheScene() {
        XCTAssertEqual(EnvironmentValues().captureExit, .backToScene)
    }

    func test_bothExits_areTranslated_inTheSevenLanguages_andNeverConfused() throws {
        for language in Self.languages {
            let bundle = try table(language)
            let close = ComposerSceneCameraCopy.disarmLabel(.closeCamera, bundle: bundle)
            let back = ComposerSceneCameraCopy.disarmLabel(.backToScene, bundle: bundle)
            XCTAssertNotEqual(close, ComposerCaptureExit.closeCamera.labelKey, "« \(language) » n'a pas la fermeture")
            XCTAssertNotEqual(back, ComposerCaptureExit.backToScene.labelKey, "« \(language) » n'a pas le retour")
            XCTAssertNotEqual(close, back, "« \(language) » confond fermer et revenir")
        }
    }

    func test_theConversationCamera_closesTheCamera_theStoryKeepsTheScene() throws {
        let couches = try ComposerCaptureTakesTests.code(
            "Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift")
        XCTAssertTrue(couches.contains(".environment(\\.captureExit, .closeCamera)"))
        let story = try ComposerCaptureTakesTests.code("Meeshy/Features/Stories/Views/StoryTrayActions.swift")
        XCTAssertFalse(story.contains("captureExit"))
    }

    func test_everyCross_speaksTheHostExit() throws {
        let barre = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerSceneCameraBar.swift")
        XCTAssertTrue(barre.contains("ComposerSceneCameraCopy.disarmLabel(captureExit)"))
        let refus = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureRefusedChrome.swift")
        XCTAssertTrue(refus.contains("ComposerSceneCameraCopy.disarmLabel(captureExit)"))
    }
}
