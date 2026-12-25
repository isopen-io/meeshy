import XCTest

/// **#19850 — une feuille ancrée se nomme toujours.** `MeeshyAnchoredSheet` exige un
/// `title` ou un `accessibilityLabel` (assertion du kit K15) : sans l'un ni l'autre,
/// une build Debug plante à l'ouverture et VoiceOver n'annonce rien en Release.
/// Les trois écrans de carte des cercles l'ouvraient sans nom.
final class AnchoredSheetNamingGuardTests: XCTestCase {

    private var appRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/SharedLocation
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent("Meeshy")
    }

    private func swiftSources() -> [URL] {
        let enumerator = FileManager.default.enumerator(at: appRoot, includingPropertiesForKeys: nil)
        return (enumerator?.allObjects as? [URL] ?? []).filter { $0.pathExtension == "swift" }
    }

    /// Les arguments d'un appel, de sa parenthèse ouvrante à la fermante appariée.
    private static func arguments(after anchor: Range<String.Index>, in code: String) -> String {
        var depth = 0
        var result = ""
        for character in code[anchor.upperBound...] {
            if character == "(" { depth += 1 }
            if character == ")" {
                depth -= 1
                if depth == 0 { return result }
            }
            if depth > 0 { result.append(character) }
        }
        return result
    }

    /// Les feuilles ancrées ouvertes sans nom dans une source. Un modificateur dont le nom ne fait que COMMENCER pareil
    /// (`.meeshyAnchoredSheetCover`, la page qui porte la feuille, #26317) n'en ouvre aucune : la feuille qu'il porte
    /// se nomme à son propre appel, jugé comme les autres.
    static func unnamedSheetCalls(in code: String) -> Int {
        var count = 0
        var cursor = code.startIndex
        while let anchor = code.range(of: ".meeshyAnchoredSheet", range: cursor..<code.endIndex) {
            cursor = anchor.upperBound
            let next = code[anchor.upperBound...].first
            guard !(next.map { $0.isLetter || $0.isNumber || $0 == "_" } ?? false) else { continue }
            let args = arguments(after: anchor, in: code)
            if !args.contains("title:") && !args.contains("accessibilityLabel:") { count += 1 }
        }
        return count
    }

    private func unnamedCallSites() throws -> [String] {
        try swiftSources().flatMap { url -> [String] in
            let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            return Array(repeating: url.lastPathComponent, count: Self.unnamedSheetCalls(in: code))
        }
    }

    func test_everyAnchoredSheet_isNamed_byATitleOrAnAccessibilityLabel() throws {
        XCTAssertFalse(swiftSources().isEmpty, "Aucune source lue : la garde ne mesurerait rien.")
        XCTAssertEqual(try unnamedCallSites(), [], "Une feuille ancrée sans titre ni accessibilityLabel plante en Debug et reste muette pour VoiceOver.")
    }

    func test_theDetector_judgesTheSheet_notTheCoverThatCarriesIt() {
        let named = "screen.meeshyAnchoredSheet(isPresented: raised, title: title) { choices }"
        let unnamed = "screen.meeshyAnchoredSheet(isPresented: raised) { choices }"
        XCTAssertEqual(Self.unnamedSheetCalls(in: named), 0)
        XCTAssertEqual(Self.unnamedSheetCalls(in: unnamed), 1)
        XCTAssertEqual(Self.unnamedSheetCalls(in: "host.meeshyAnchoredSheetCover(isPresented: asked) { screen, raised in \(named) }"), 0,
                       "La page qui porte la feuille n'a pas de nom à donner.")
        XCTAssertEqual(Self.unnamedSheetCalls(in: "host.meeshyAnchoredSheetCover(isPresented: asked) { screen, raised in \(unnamed) }"), 1,
                       "La feuille qu'elle porte reste jugée.")
    }

    func test_theThreeCircleMapScreens_openANamedSheet() throws {
        let screens = ["NearbyMapScreen.swift", "PersonLocationMapScreen.swift", "BloodLocationScreen.swift"]
        let unnamed = Set(try unnamedCallSites())
        XCTAssertTrue(unnamed.isDisjoint(with: screens), "Carte des cercles : \(unnamed.intersection(screens).sorted())")
    }
}
