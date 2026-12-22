import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #25896 — passe d'interface du composer (#21517), géographie inchangée : tout
/// mouvement passe par les jetons de K26, la réduction se lit en entier (système
/// OU préférence de l'app), et le verre des boutons et des plaques vient du kit.
@MainActor
final class ComposerPassGuardTests: XCTestCase {

    private static let folder = "Meeshy/Features/Composer"

    /// Les courbes qui ne sont pas un jeton, comptées et nommées : le voile de la
    /// bascule de caméra, la sortie du panneau d'écriture, l'image de couverture,
    /// la piste de découpe (#25417), le chrome qui s'endort, le flash et l'appui
    /// du déclencheur, le tremblement du réordonnancement.
    private static let namedCurves: [String: Int] = [
        "ComposerCameraSwitchVeilStyle.swift": 1,
        "ComposerRailMode.swift": 1,
        "ComposerCapturePreview.swift": 1,
        "ComposerTrimTrack.swift": 1,
        "ComposerCaptureChromeLegibility.swift": 1,
        "ComposerShutterFeedback.swift": 2,
        "ComposerSlideRail.swift": 1,
    ]

    private func sources() throws -> [(name: String, code: String)] {
        let folder = AppSourceGuard.appRoot.appendingPathComponent(Self.folder)
        return try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" }
            .map { ($0.lastPathComponent, AppSourceGuard.stripComments(try String(contentsOf: $0, encoding: .utf8))) }
    }

    private func code(_ name: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("\(Self.folder)/\(name)"))
    }

    private func count(_ patterns: [String], in source: String) -> Int {
        patterns.reduce(0) { $0 + source.components(separatedBy: $1).count - 1 }
    }

    // MARK: - Le mouvement

    func test_composer_declaresNoLocalSpring() throws {
        let files = try sources()
        XCTAssertGreaterThan(files.count, 100, "la garde ne lirait rien")
        for file in files {
            XCTAssertEqual(count([".spring(", "interpolatingSpring("], in: file.code), 0,
                           "\(file.name) : un ressort local au lieu d'un jeton K26")
        }
    }

    func test_composer_keepsOnlyItsNamedCurves() throws {
        let found = try sources().reduce(into: [String: Int]()) { found, file in
            let total = count([".easeOut(", ".easeInOut(", ".easeIn("], in: file.code)
            if total > 0 { found[file.name] = total }
        }
        XCTAssertEqual(found, Self.namedCurves, "une courbe locale au lieu d'un jeton K26, ou une exception partie")
    }

    func test_composer_readsTheWholeReductionPreference() throws {
        for file in try sources() where file.name != "ComposerTrimTrack.swift" {
            XCTAssertFalse(file.code.contains("\\.accessibilityReduceMotion"),
                           "\(file.name) : la préférence de l'app est ignorée, lire @MeeshyReduceMotion")
            XCTAssertFalse(file.code.contains("UIAccessibility.isReduceMotionEnabled"),
                           "\(file.name) : lecture hors de l'environnement")
        }
    }

    func test_displacements_areDryUnderReduction() {
        XCTAssertNil(ComposerCaptureMount<EmptyView>.growth(reduce: true))
        XCTAssertEqual(ComposerCaptureMount<EmptyView>.growth(reduce: false), MeeshyMotion.animation(.rise, reduce: false))
        XCTAssertNil(ComposerSelectionChrome.propertiesAnimation(reduceMotion: true))
        XCTAssertEqual(ComposerSelectionChrome.propertiesAnimation(reduceMotion: false),
                       MeeshyMotion.animation(.rise, reduce: false))
        XCTAssertNil(ComposerToolFocus.transition(reduceMotion: true))
    }

    func test_liftAnimation_withoutKeyboard_isThePropertiesSpring() {
        XCTAssertEqual(ComposerSceneKeyboard().liftAnimation(reduceMotion: false, now: Date(timeIntervalSince1970: 0)),
                       ComposerSelectionChrome.propertiesAnimation(reduceMotion: false),
                       "la scène et ses propriétés bougent ensemble")
    }

    func test_lockSeal_isTheMorphToken_andFadesUnderReduction() {
        XCTAssertEqual(ComposerLockSeal.animation(reduceMotion: false), MeeshyMotion.animation(.morph, reduce: false))
        XCTAssertEqual(ComposerLockSeal.animation(reduceMotion: true), MeeshyMotion.animation(.morph, reduce: true))
    }

    // MARK: - Le verre

    func test_composer_drawsNoLegacyRegularGlass() throws {
        for file in try sources() {
            XCTAssertFalse(file.code.contains(".adaptiveGlass("), "\(file.name) : le verre du kit (`meeshyGlass`)")
        }
    }

    func test_floatingPlates_shareOnePlate() throws {
        for name in ["ComposerInlineToolPanel.swift", "ComposerSceneFrise.swift", "ComposerFrameBand.swift",
                     "ComposerSelectionRail.swift", "ComposerLabeledRail.swift", "ComposerSceneMenu.swift",
                     "ComposerSceneDescriptionEditor.swift", "ComposerObjectEditorView.swift",
                     "ComposerSceneEffectCarousel.swift", "ComposerSceneSurface+Floors.swift",
                     "ComposerExportProgressVeil.swift"] {
            XCTAssertTrue(try code(name).contains(".modifier(ComposerScenePlate(cornerRadius: "), "\(name) redessine sa plaque")
        }
    }

    /// Un verre posé dans une plaque ne dessine rien : un bouton `kind: .glass` n'y
    /// serait qu'un mot nu, et un bouton rond qu'un glyphe nu.
    func test_buttonsInsideAPlate_keepAVisibleShape() throws {
        for name in ["ComposerSceneFrise.swift", "ComposerMediaVolume.swift"] {
            let source = try code(name)
            XCTAssertFalse(source.contains("kind: .glass"), "\(name) : un bouton de verre dans une plaque est invisible")
            XCTAssertTrue(source.contains("kind: .tinted, size: .s36"), "\(name) : la capsule d'un bouton de plaque")
        }
        for name in ["ComposerSceneFrise.swift", "ComposerSelectionRail.swift"] {
            XCTAssertTrue(try code(name).contains(".modifier(ComposerPlateDisc(diameter: "), "\(name) : le disque d'un bouton de plaque")
        }
    }

    func test_intakeGhost_mountsTheKitRingAndButton() throws {
        let ghost = try code("ComposerSceneIntakeGhost.swift")
        XCTAssertTrue(ghost.contains("MeeshyProgressRing(progress: intake.ringFraction, label: nil"))
        XCTAssertFalse(ghost.contains(".trim(from:"), "l'arc redessiné")
        XCTAssertTrue(ghost.contains("\"composer.intake.cancel\""))
    }

    // MARK: - Les rangées de choix

    func test_choiceRows_areTheKitChipRow() throws {
        for name in ["ComposerMediaControls.swift", "ComposerSharedPalette.swift", "ComposerMediaLookPanel.swift",
                     "ComposerHashtagSheet.swift", "ComposerAudienceSheet.swift",
                     "MeeshyComposerHost+AnchoredSheet.swift"] {
            XCTAssertTrue(try code(name).contains("MeeshyChipRow("), "\(name) redessine ses puces")
        }
    }

    /// Une puce au même état ne reprend pas ses closures : la rangée change
    /// d'identité avec le média visé, sinon elle rogne le précédent.
    func test_cropPads_areRebuiltForEachMedia() throws {
        XCTAssertTrue(try code("ComposerMediaControls.swift")
            .contains(#".id("\(media.id)-\(media.measuredAspectRatio ?? 0)")"#),
                      "la rangée garderait les closures du média précédent")
    }

    func test_cropPads_serveARatioOnlyOnceTheSourceIsMeasured() {
        var media = StoryMediaObject(id: "m", kind: .image, aspectRatio: 1)
        media.measuredAspectRatio = nil
        XCTAssertTrue(ComposerMediaCropPads.isServed(.free, media: media))
        XCTAssertFalse(ComposerMediaCropPads.isServed(.square, media: media))
        media.measuredAspectRatio = 1.5
        XCTAssertTrue(ComposerMediaCropPads.isServed(.square, media: media))
    }
}
