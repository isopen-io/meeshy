import XCTest

/// Une seule carte (#24833) : tout ce qui montre une carte dessine sur la base
/// `LocationMapCanvas` et ses couches. Un moteur de carte, c'est un
/// `MKMapView`, un `Map(` SwiftUI ou un `MKMapSnapshotter`.
///
/// Les moteurs qui restent sont inscrits ici, un par fichier, avec leur raison
/// et l'issue qui les migre. Un moteur nouveau hors de la liste rougit, et une
/// exception dont le fichier ne contient plus de moteur rougit aussi : la
/// liste ne peut que rétrécir.
final class MapEngineSourceGuardTests: XCTestCase {

    private static let base = "apps/ios/Meeshy/Features/SharedLocation/Map/LocationMapCanvas.swift"

    private static let exemptions: [String: String] = [
        "apps/ios/Meeshy/Features/UnifiedMap/UnifiedMapCanvas.swift":
            "publications, densité et zones avec les clusters MapKit — migration #24904",
        "apps/ios/Meeshy/Features/Main/Views/NearbyDensityOverlay.swift":
            "découverte « autour de moi », densité et publications — migration #24904",
        "apps/ios/Meeshy/Features/Main/Views/FeedPostsMapView.swift":
            "publications du fil sur la carte — migration #24904",
        "apps/ios/Meeshy/Features/Contacts/SharedLocationsMapSection.swift":
            "positions partagées de l'onglet Cercles — migration #24905",
        "packages/MeeshySDK/Sources/MeeshyUI/Compatibility/AdaptiveMap.swift":
            "carte du sélecteur de lieu, deux chemins iOS 16 / iOS 17 — migration #24906",
        "packages/MeeshySDK/Sources/MeeshyUI/Location/LocationFullscreenView.swift":
            "plus aucun hôte dans l'app depuis #24907 (LocationPlaceMapScreen) ; son retrait du SDK revient à la plateforme partagée",
        "packages/MeeshySDK/Sources/MeeshyUI/Location/LocationMapThumbnailProvider.swift":
            "image fixe d'un lieu dans une liste qui défile ; la forme « vignette » de #24833 décide de son sort",
        "apps/ios/MeeshyNotificationContentExtension/NotificationExpandedViews.swift":
            "extension de notification : elle ne lie pas le code de l'app, donc pas la base",
        "apps/ios/MeeshyNotificationExtension/NSELocationSnapshot.swift":
            "extension de service de notification : l'image du lieu jointe au push, sans interface",
    ]

    private static let scannedRoots = [
        "apps/ios/Meeshy",
        "apps/ios/MeeshyNotificationContentExtension",
        "apps/ios/MeeshyNotificationExtension",
        "apps/ios/MeeshyShareExtension",
        "apps/ios/MeeshyWidgets",
        "packages/MeeshySDK/Sources",
    ]

    private static let enginePatterns: [NSRegularExpression] = [
        #"\bMKMapView\s*\("#,
        #":\s*MKMapView\b"#,
        #"(?<![A-Za-z0-9_.])Map\s*\("#,
        #"\bMKMapSnapshotter\s*\("#,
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

    private struct Source {
        let path: String
        let code: String
    }

    private func sources() throws -> [Source] {
        let rootPath = Self.repoRoot.standardizedFileURL.path + "/"
        return try Self.scannedRoots.flatMap { root -> [Source] in
            let url = Self.repoRoot.appendingPathComponent(root)
            guard FileManager.default.fileExists(atPath: url.path) else { return [] }
            let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil))
            return enumerator.compactMap { $0 as? URL }
                .filter { $0.pathExtension == "swift" }
                .compactMap { file -> Source? in
                    guard let text = try? String(contentsOf: file, encoding: .utf8) else { return nil }
                    let path = file.standardizedFileURL.path.replacingOccurrences(of: rootPath, with: "")
                    return Source(path: path, code: Self.strippingComments(text))
                }
        }
    }

    private static func strippingComments(_ source: String) -> String {
        source
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { line -> String in
                guard let range = line.range(of: "//") else { return String(line) }
                return String(line[line.startIndex..<range.lowerBound])
            }
            .joined(separator: "\n")
    }

    private static func drawsAMap(_ code: String) -> Bool {
        let range = NSRange(code.startIndex..., in: code)
        return enginePatterns.contains { $0.firstMatch(in: code, range: range) != nil }
    }

    private func engineFiles() throws -> Set<String> {
        Set(try sources().filter { Self.drawsAMap($0.code) }.map(\.path))
    }

    func test_scan_readsTheAppTheExtensionsAndTheSDK() throws {
        let paths = try sources().map(\.path)
        XCTAssertGreaterThan(paths.count, 1_000, "le balayage doit lire l'app et le SDK, sinon il ne mesure rien")
        XCTAssertTrue(paths.contains(Self.base), "la base doit être lue par le balayage")
    }

    func test_theBase_isAMapEngine() throws {
        XCTAssertTrue(try engineFiles().contains(Self.base),
            "\(Self.base) doit rester la base : si elle a changé de nom, mettre la garde à jour")
    }

    func test_noMapEngine_outsideTheBaseAndItsExemptions() throws {
        let strays = try engineFiles()
            .subtracting([Self.base])
            .subtracting(Self.exemptions.keys)
            .sorted()
        XCTAssertEqual(strays, [],
            "Une carte se dessine sur LocationMapCanvas et ses couches (#24833), pas sur un MKMapView, un Map( ou un MKMapSnapshotter de plus : \(strays)")
    }

    func test_everyExemption_stillHoldsAMapEngine() throws {
        let engines = try engineFiles()
        let dead = Self.exemptions.keys.filter { !engines.contains($0) }.sorted()
        XCTAssertEqual(dead, [],
            "Ces fichiers ne dessinent plus de carte à part : retirer leur exception. \(dead)")
    }

    func test_drawsAMap_recognisesEachEngineForm_andIgnoresLookalikes() {
        XCTAssertTrue(Self.drawsAMap("let view = MKMapView(frame: .zero)"))
        XCTAssertTrue(Self.drawsAMap("final class Canvas: MKMapView {}"))
        XCTAssertTrue(Self.drawsAMap("func update(_ map: MKMapView) {}"))
        XCTAssertTrue(Self.drawsAMap("Map(position: $position) { }"))
        XCTAssertTrue(Self.drawsAMap("let s = MKMapSnapshotter(options: options)"))
        XCTAssertFalse(Self.drawsAMap("extension Coordinator: MKMapViewDelegate {}"))
        XCTAssertFalse(Self.drawsAMap("let names = items.map(\\.name)"))
        XCTAssertFalse(Self.drawsAMap("let tile = UnifiedMap(model: model)"))
        XCTAssertFalse(Self.drawsAMap(Self.strippingComments("// un MKMapView(frame:) à part")))
    }
}
