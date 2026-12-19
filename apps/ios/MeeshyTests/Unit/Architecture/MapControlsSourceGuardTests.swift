import XCTest

/// Un seul jeu de contrôles de carte (#24908) : « ma position », le fond et la boussole se posent par
/// `LocationMapControls`, et nulle part ailleurs. « Me recentrer » s'écrivait de quatre façons (`location.fill`, deux
/// `scope` qui recadraient les épingles et pas moi, `MapUserLocationButton` du SDK) : un cinquième rougit ici.
///
/// Et ma position se lit par la source partagée : `LocationMapOwnPosition` ne crée plus de `CLLocationManager` jetable.
final class MapControlsSourceGuardTests: XCTestCase {

    private static let component = "apps/ios/Meeshy/Features/SharedLocation/Map/LocationMapControls.swift"
    private static let ownPosition = "apps/ios/Meeshy/Features/SharedLocation/Map/LocationMapOwnPosition.swift"

    /// Les contrôles système d'une carte SwiftUI, tenus par le sélecteur de lieu tant qu'il n'est pas la forme
    /// « choix » de la base.
    private static let exemptions: [String: String] = [
        "packages/MeeshySDK/Sources/MeeshyUI/Compatibility/AdaptiveMap.swift":
            "contrôles système de l'ancienne carte SwiftUI du sélecteur, sans hôte depuis #24906 ; son retrait du SDK revient à la plateforme partagée",
    ]

    private static let scannedRoots = ["apps/ios/Meeshy", "packages/MeeshySDK/Sources"]

    private static let controlPatterns: [NSRegularExpression] = [
        #"\bMapUserLocationButton\s*\("#,
        #"\bMapCompass\s*\("#,
        #""location\.north\.line""#,
        #"MeeshyGlassButton\s*\(\s*systemImage:\s*"(scope|location\.fill|location)""#,
        #"\bLocationMapControlGlyph\."#,
        #"\bLocationMapControlCopy\."#,
        #""(locationMap\.recenter|location\.recenter|locationMap\.layers|locationMap\.northUp|unifiedMap\.button\.locate)""#,
    ].map { try! NSRegularExpression(pattern: $0) }

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Architecture
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // ios
            .deletingLastPathComponent()   // apps
            .deletingLastPathComponent()
    }

    private func sources() throws -> [(path: String, code: String)] {
        let rootPath = Self.repoRoot.standardizedFileURL.path + "/"
        return try Self.scannedRoots.flatMap { root -> [(path: String, code: String)] in
            let url = Self.repoRoot.appendingPathComponent(root)
            let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil))
            return enumerator.compactMap { $0 as? URL }
                .filter { $0.pathExtension == "swift" }
                .compactMap { file in
                    guard let text = try? String(contentsOf: file, encoding: .utf8) else { return nil }
                    let path = file.standardizedFileURL.path.replacingOccurrences(of: rootPath, with: "")
                    return (path, AppSourceGuard.stripComments(text))
                }
        }
    }

    static func drawsAMapControl(_ code: String) -> Bool {
        let range = NSRange(code.startIndex..., in: code)
        return controlPatterns.contains { $0.firstMatch(in: code, range: range) != nil }
    }

    func test_scan_readsTheAppAndTheSDK() throws {
        let paths = try sources().map(\.path)
        XCTAssertGreaterThan(paths.count, 1_000, "le balayage doit lire l'app et le SDK, sinon il ne mesure rien")
        XCTAssertTrue(paths.contains(Self.component), "le composant doit être lu par le balayage")
    }

    func test_noMapControl_outsideTheComponent() throws {
        let strays = try sources()
            .filter { Self.drawsAMapControl($0.code) }
            .map(\.path)
            .filter { $0 != Self.component && Self.exemptions[$0] == nil }
            .sorted()
        XCTAssertEqual(strays, [],
            "« Ma position », le fond et la boussole se posent par LocationMapControls (#24908), pas par un bouton de plus : \(strays)")
    }

    func test_everyExemption_stillHoldsAMapControl() throws {
        let holders = Set(try sources().filter { Self.drawsAMapControl($0.code) }.map(\.path))
        let dead = Self.exemptions.keys.filter { !holders.contains($0) }.sorted()
        XCTAssertEqual(dead, [], "Ces fichiers ne posent plus de contrôle à part : retirer leur exception. \(dead)")
    }

    func test_ownPosition_createsNoThrowawayLocationManager() throws {
        let code = try XCTUnwrap(try sources().first { $0.path == Self.ownPosition }?.code,
                                 "LocationMapOwnPosition doit vivre dans son fichier")
        XCTAssertFalse(code.contains("CLLocationManager("),
                       "ma position se lit par la source partagée (NearbyLocationProvider), jamais par un gestionnaire jetable")
    }

    func test_drawsAMapControl_recognisesEachForm_andIgnoresLookalikes() {
        XCTAssertTrue(Self.drawsAMapControl("MapUserLocationButton()"))
        XCTAssertTrue(Self.drawsAMapControl("MapCompass(scope: ns)"))
        XCTAssertTrue(Self.drawsAMapControl(#"Image(systemName: "location.north.line")"#))
        XCTAssertTrue(Self.drawsAMapControl(#"MeeshyGlassButton(systemImage: "scope", label: x, action: {})"#))
        XCTAssertTrue(Self.drawsAMapControl(#"MeeshyGlassButton(systemImage: "location.fill", label: x, action: {})"#))
        XCTAssertTrue(Self.drawsAMapControl("Image(systemName: LocationMapControlGlyph.compass)"))
        XCTAssertTrue(Self.drawsAMapControl(#"String(localized: "location.recenter", defaultValue: "Recentrer")"#))
        XCTAssertFalse(Self.drawsAMapControl(#"Image(systemName: "scope")"#))
        XCTAssertFalse(Self.drawsAMapControl(#"MeeshyButton(title, systemImage: "location.fill", kind: .accent)"#))
        XCTAssertFalse(Self.drawsAMapControl("LocationMapControls(style: style, locate: .away)"))
    }
}
