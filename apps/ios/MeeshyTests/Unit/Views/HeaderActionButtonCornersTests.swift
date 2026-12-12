import XCTest
@testable import Meeshy

/// **Les coins d'un bouton d'en-tête se peignent DANS sa face de verre** (#23518).
///
/// Dans l'en-tête Chats, les disques vivent dans un conteneur de verre qui composite le verre par-dessus tout
/// ce qui n'en est pas le contenu : l'icône de cercle, posée hors du bouton, passait sous le disque. Les deux
/// coins passent par `glassBadge`, et la face les peint comme contenu du verre.
@MainActor
final class HeaderActionButtonCornersTests: XCTestCase {

    func test_paintsCorners_nothingToSay_keepsTheBareFace() {
        XCTAssertFalse(HeaderActionButton.paintsCorners(badgeCount: 0, circleLevels: []))
    }

    func test_paintsCorners_aCircleWithoutCount_goesThroughTheFace() {
        XCTAssertTrue(HeaderActionButton.paintsCorners(badgeCount: 0, circleLevels: [.close]))
    }

    func test_paintsCorners_aCount_goesThroughTheFace() {
        XCTAssertTrue(HeaderActionButton.paintsCorners(badgeCount: 2, circleLevels: []))
    }

    func test_glassChrome_paintsNothingOutsideTheGlassBadge() throws {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/FriendsHeaderButton.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: file, encoding: .utf8))
        let glass = try XCTUnwrap(source.range(of: "private var glass: some View"))
        let end = try XCTUnwrap(source.range(of: "static func paintsCorners"))
        let glassBody = String(source[glass.upperBound..<end.lowerBound])

        XCTAssertTrue(glassBody.contains(".glassBadge"))
        XCTAssertFalse(glassBody.contains(".overlay("), "un coin posé hors de la face passe sous le verre")
    }

    func test_glassFace_paintsItsCornersAsGlassContent() throws {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyGlassButton.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: file, encoding: .utf8))
        let badge = try XCTUnwrap(source.range(of: ".overlay(alignment: .topTrailing) { badge"))
        let glass = try XCTUnwrap(source.range(of: ".modifier(MeeshyGlassButtonGlassLayer"))

        XCTAssertLessThan(badge.lowerBound, glass.lowerBound, "un coin posé après le verre passe dessous dans un conteneur")
    }
}
