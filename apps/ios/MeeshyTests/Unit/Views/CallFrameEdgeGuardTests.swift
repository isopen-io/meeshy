import XCTest
@testable import Meeshy

/// **#24304 — les petits cadres d'un appel n'ont plus de contour, seulement une ombre de bordure** (demande du
/// porteur, 2026-12-17). « Vous », les tuiles de groupe, la vignette réduite et son incrustation, l'aperçu de la
/// bannière : aucun ne trace de trait ; chacun se détache du fond par la MÊME ombre (`CallFrameEdgeShadow`).
@MainActor
final class CallFrameEdgeGuardTests: XCTestCase {
    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/\(path)"))
    }

    func test_smallFrames_drawNoOutline() throws {
        let sites: [(file: String, from: String, until: String)] = [
            ("Views/CallTileChrome.swift", "struct CallSelfTileClip", "\n}"),
            ("Views/CallParticipantVisual.swift", "var body: some View", "private func resolveRemoteProfile"),
            ("Views/GroupCallStageView.swift", ".animation(.easeInOut(duration: CallRemoteVideoFade.duration(reduceMotion: reduceMotion)), value: showsImage)", ".modifier(CallSpeakerHalo("),
            ("Views/IncomingCallView.swift", "LocalCameraVideoView(", ".accessibilityElement()"),
            ("Views/CallReducedFrameBadges.swift", "LocalCameraVideoView(", ".accessibilityHidden(true)"),
        ]
        for site in sites {
            let source = try code(site.file)
            let start = try XCTUnwrap(source.range(of: site.from), site.file)
            let rest = source[start.upperBound...]
            let end = try XCTUnwrap(rest.range(of: site.until), site.file)
            let block = rest[..<end.lowerBound]
            XCTAssertFalse(block.contains(".stroke("), "\(site.file) — un petit cadre d'appel n'a aucun contour")
            XCTAssertFalse(block.contains("strokeBorder"), "\(site.file) — un petit cadre d'appel n'a aucun contour")
        }
    }

    func test_smallFrames_standOutByTheSharedShadowOfTheirBorder() throws {
        let shadowed = [
            "Views/GroupCallStageView.swift",
            "Views/IncomingCallView.swift",
            "Views/CallReducedFrameBadges.swift",
            "Views/CallView+SelfView.swift",
            "Views/CallBubbleView.swift",
            "Views/CallInAppBannerView.swift",
        ]
        for file in shadowed {
            XCTAssertTrue(try code(file).contains(".modifier(CallFrameEdgeShadow())"), "\(file) — l'ombre de bordure partagée")
        }
        let chrome = try code("Views/CallTileChrome.swift")
        XCTAssertTrue(chrome.contains("radius: CallFrameEdge.shadowRadius, y: CallFrameEdge.shadowY"), "une seule recette d'ombre")
    }
}
