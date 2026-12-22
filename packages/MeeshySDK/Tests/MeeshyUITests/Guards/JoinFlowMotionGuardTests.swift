import XCTest

/// Passe d'interface « contacts » (#25669) : l'arrivée par un lien bouge sur les
/// jetons de K26, célèbre la réussite d'un rebond franc, ferme par UN ✕ du kit
/// à la même place sur toutes les phases, et ne redessine aucun verre.
final class JoinFlowMotionGuardTests: XCTestCase {

    private static func source(_ file: String) -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/JoinFlow/\(file)")
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        return text.components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    private static let files = ["JoinFlowScreen.swift", "AnonymousJoinFormView.swift",
                                "InviteLanding/InviteLandingView.swift", "InviteLanding/InviteChoicesPanel.swift",
                                "InviteLanding/InviteGroupCard.swift"]

    func test_joinFlowViews_whenRead_declareNoLocalCurveNorHandDrawnGlass() {
        for file in Self.files {
            let source = Self.source(file)
            XCTAssertFalse(source.isEmpty, "\(file) introuvable")
            XCTAssertFalse(source.contains(".spring("), "\(file) déclare encore un ressort local")
            XCTAssertFalse(source.contains(".easeOut("), "\(file) déclare encore une courbe locale")
            XCTAssertFalse(source.contains(".ultraThinMaterial"), "\(file) redessine encore un verre")
        }
    }

    func test_success_whenReached_celebratesThroughTheKit() {
        XCTAssertTrue(Self.source("JoinFlowScreen.swift").contains("MeeshyMotion.animation(named: .celebrate"))
    }

    func test_close_whenDrawn_isTheKitGlassCross() {
        for file in ["JoinFlowScreen.swift", "InviteLanding/InviteLandingView.swift", "AnonymousJoinFormView.swift"] {
            XCTAssertTrue(Self.source(file).contains("MeeshyGlassButton(systemImage: \"xmark\""),
                          "\(file) dessine encore son propre « Fermer »")
        }
    }

    func test_submit_whenDrawn_isTheKitButton() {
        let source = Self.source("AnonymousJoinFormView.swift")
        XCTAssertTrue(source.contains("isPending: isSubmitting"))
        XCTAssertFalse(source.contains("ProgressView()"), "l'attente se dit par le bouton du kit")
    }
}
