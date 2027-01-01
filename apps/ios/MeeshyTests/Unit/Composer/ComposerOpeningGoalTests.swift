import XCTest
@testable import Meeshy

/// #26958 — chaque élément de la zone de création ouvre ce qu'il montre, quels
/// que soient les réglages d'ouverture du composeur.
@MainActor
final class ComposerOpeningGoalTests: XCTestCase {

    private func plan(_ goal: ComposerOpeningGoal, empty: Bool = true, serves: Bool = true, os: Int = 26,
                      preferences: ComposerOpeningPreferences = .init(armsCamera: false, opensLibrary: false)) -> ComposerOpeningPlan {
        ComposerOpeningPlan.resolve(origin: .feedComposer, goal: goal, compositionIsEmpty: empty, format: .post,
                                    sceneServesCapture: serves, preferences: preferences, systemMajorVersion: os)
    }

    func test_library_opensThePhotoLibrary_evenWithEverythingSetOff_andNeverTheCamera() {
        XCTAssertEqual(plan(.library), ComposerOpeningPlan(armsCamera: false, library: .halfHeight))
        XCTAssertEqual(plan(.library, empty: false), ComposerOpeningPlan(armsCamera: false, library: .halfHeight))
        XCTAssertEqual(plan(.library, os: 16).library, .fullScreen)
    }

    func test_camera_armsTheCameraAlone() {
        XCTAssertEqual(plan(.camera), ComposerOpeningPlan(armsCamera: true, library: nil))
        XCTAssertEqual(plan(.camera, serves: false), .nothing)
    }

    func test_textAndDraft_openNothingInFront() {
        let everything = ComposerOpeningPreferences(armsCamera: true, opensLibrary: true)
        XCTAssertEqual(plan(.text, preferences: everything), .nothing)
        XCTAssertEqual(plan(.draft, preferences: everything), .nothing)
    }

    func test_text_opensThePostText_andTheOtherGoalsDoNot() {
        for format in [ComposerFormat.post, .reel] {
            XCTAssertTrue(ComposerPostTextPill.opensOnAppear(opening: .cameraReady, format: format, goal: .text))
            for goal in [ComposerOpeningGoal.library, .camera, .draft] {
                XCTAssertFalse(ComposerPostTextPill.opensOnAppear(opening: .cameraReady, format: format, goal: goal))
            }
        }
    }
}
