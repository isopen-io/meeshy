import XCTest

/// Passe d'interface « feed » (#21859, constats feed-32 et feed-33) : la liste des
/// communautés ne montre qu'un seul « Créer », et les écrans de communauté
/// bougent sur les jetons de K26, « Réduire les animations » compris.
final class CommunityScreensMotionGuardTests: XCTestCase {

    private static func source(_ file: String) -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Community/\(file)")
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        return text.components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    private static let files = ["CommunityListScreen.swift", "CommunityCreateScreen.swift", "CommunitySettingsScreen.swift",
                                 "CommunityDetailScreen.swift", "CommunityAddChannelScreen.swift"]

    func test_listHeaderPlus_hidesExactlyWhenTheEmptyStateOffersCreation() {
        let source = Self.source("CommunityListScreen.swift")
        XCTAssertTrue(source.contains("if phase != .empty {"),
                      "le « + » de l'en-tête doublait « Créer une communauté » de l'état vide")
        XCTAssertTrue(source.contains("case .empty:"), "l'état vide est la phase où le « + » se tait")
    }

    func test_communityScreens_declareNoLocalSpringNorBareWithAnimation() {
        for file in Self.files {
            let source = Self.source(file)
            XCTAssertFalse(source.contains(".spring("), "\(file) déclare encore un ressort local")
            XCTAssertFalse(source.contains("withAnimation"), "\(file) anime encore hors des jetons")
            XCTAssertFalse(source.contains("animation: .default"), "\(file) relâche encore sur une courbe locale")
            XCTAssertFalse(source.contains("MeeshyAnimation.springFast"), "\(file) lit encore l'ancienne table")
        }
    }

    func test_listCascade_isTheRiseToken_cappedByTheKitDelay() {
        let source = Self.source("CommunityListScreen.swift")
        XCTAssertTrue(source.contains("MeeshyMotion.animation(.rise, reduce: reduceMotion)?.delay(MeeshyMotion.delay(index: index))"))
        XCTAssertFalse(source.contains("Double(index) * 0.04"))
    }

    func test_screensThatAnimateImperatively_readReduceMotion() {
        for file in Self.files where Self.source(file).contains("meeshyWithMotion(") {
            let source = Self.source(file)
            XCTAssertTrue(source.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"),
                          "\(file) anime sans lire « Réduire les animations »")
        }
    }
}
