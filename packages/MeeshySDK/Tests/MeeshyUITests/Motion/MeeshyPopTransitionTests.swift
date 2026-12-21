import XCTest
import SwiftUI
@testable import MeeshyUI

/// LES COMPOSANTS REBONDISSENT EN APPARAISSANT ET EN DISPARAISSANT.
///
/// Le rebond n'ajoute aucun jeton : il lit `morph` (le seul ressort qui
/// dépasse) à l'entrée et `rise` à la sortie. Ces gardes tiennent la recette
/// et empêchent le retour du couple « échelle + fondu » écrit à la main, qui
/// ne rebondissait pas et ignorait la préférence « Réduire les animations ».
final class MeeshyPopTransitionTests: XCTestCase {

    func test_theEntrySpring_overshoots_andTheExitSpring_isDrier() throws {
        let entry = MeeshyMotionRecipe.resolve(token: .morph)
        let exit = MeeshyMotionRecipe.resolve(token: .rise)
        let entryDamping = try XCTUnwrap(entry.damping)
        let exitDamping = try XCTUnwrap(exit.damping)
        XCTAssertLessThan(entryDamping, 0.8, "l'entrée doit dépasser sa taille pour rebondir")
        XCTAssertGreaterThan(exitDamping, entryDamping, "la sortie se rétracte plus sèchement que l'entrée")
        XCTAssertLessThanOrEqual(entry.durationMilliseconds, MeeshyMotionRecipe.nonLoopCeilingMilliseconds)
    }

    @MainActor
    func test_theDefaultScale_isCloseEnoughForSmallComponents() {
        XCTAssertEqual(AnyTransition.meeshyPopDefaultScale, 0.86, accuracy: 0.0001)
    }

    func test_thePop_readsTheTokens_andTheReducedFade() throws {
        let code = ComposerSourceGuard.stripComments(
            try String(
                contentsOf: ComposerSourceGuard.packageRoot
                    .appendingPathComponent("Sources/MeeshyUI/Kit/MeeshyPopTransition.swift"),
                encoding: .utf8
            )
        )
        XCTAssertTrue(code.contains("MeeshyMotion.animation(.morph"))
        XCTAssertTrue(code.contains("MeeshyMotion.animation(.rise"))
        XCTAssertTrue(code.contains("meeshyTransition("), "le rebond passe par la transition qui lit « Réduire les animations »")
        XCTAssertTrue(code.contains("MeeshyMotion.reducedFade"))
        XCTAssertFalse(code.contains(".spring("), "aucun ressort écrit à la main : il vient de la recette")
    }

    /// Le SDK n'écrit plus « échelle + fondu » à la main : il appelle le rebond.
    func test_theSDK_noLongerHandWritesScaleAndFade() throws {
        let sources = ComposerSourceGuard.packageRoot.appendingPathComponent("Sources/MeeshyUI")
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil))
        var offenders: [String] = []
        for case let url as URL in enumerator where url.pathExtension == "swift" {
            let code = try String(contentsOf: url, encoding: .utf8)
            if code.contains(".transition(.scale.combined(with: .opacity))") {
                offenders.append(url.lastPathComponent)
            }
        }
        XCTAssertEqual(offenders, [], "remplacer par `.meeshyPopTransition()`")
    }
}
