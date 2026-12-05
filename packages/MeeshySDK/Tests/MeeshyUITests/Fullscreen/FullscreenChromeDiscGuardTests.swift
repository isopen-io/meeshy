import XCTest
@testable import MeeshyUI

/// **Le disque partagé par les visionneuses plein écran** (#21858, galerie-28, 29).
///
/// Il se soulève au pointeur d'iPad, se lit en grand contenu, et une opération
/// en cours pose l'anneau DANS le disque au lieu d'un indicateur nu qui
/// faisait sauter la forme. Ni la teinte ni les cotes ne changent
/// (`FullscreenChromeMetricsTests`).
final class FullscreenChromeDiscGuardTests: XCTestCase {

    private func source() throws -> String {
        let url = ComposerSourceGuard.packageRoot
            .appendingPathComponent("Sources/MeeshyUI/Fullscreen/FullscreenChromeButton.swift")
        return ComposerSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    func test_chromeDisc_liftsUnderThePointer() throws {
        XCTAssertTrue(try source().contains(".meeshyPointerLift(in: Circle())"))
    }

    func test_chromeDisc_whileBusy_keepsItsShape_withTheKitRingInside() throws {
        let code = try source()
        XCTAssertTrue(code.contains("MeeshyProgressRing(progress: nil"))
        XCTAssertTrue(code.contains("FullscreenChromeDisc(systemImage: FullscreenChromeSymbol.more, tone: tone, isBusy: isBusy)"))
        XCTAssertFalse(code.contains("ProgressView()"), "plus d'indicateur nu à la place du disque")
    }

    func test_chromeButton_andMoreMenu_showTheLargeContentViewer() throws {
        XCTAssertEqual(try source().components(separatedBy: ".accessibilityShowsLargeContentViewer").count - 1, 2,
                       "le bouton et le menu ⋯ se lisent en grand contenu")
    }
}
