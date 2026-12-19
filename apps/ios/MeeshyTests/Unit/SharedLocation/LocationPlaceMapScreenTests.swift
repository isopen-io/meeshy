import XCTest
@testable import Meeshy

/// Le lieu ouvert en grand (#24907) est la forme « grand » de la carte commune : la base `LocationMapCanvas`, ma
/// position et les contrôles de toutes les cartes. Aucun hôte de l'app n'ouvre plus la carte SwiftUI du SDK.
@MainActor
final class LocationPlaceMapScreenTests: XCTestCase {

    func test_title_isThePlaceName_orTheSharedPosition() {
        XCTAssertEqual(LocationPlaceMapCopy.title("Tour Eiffel"), "Tour Eiffel")
        XCTAssertEqual(LocationPlaceMapCopy.title(nil), LocationPlaceMapCopy.sharedPosition)
        XCTAssertEqual(LocationPlaceMapCopy.title(""), LocationPlaceMapCopy.sharedPosition)
        XCTAssertFalse(LocationPlaceMapCopy.sharedPosition.isEmpty)
        XCTAssertFalse(LocationPlaceMapCopy.openInMaps.isEmpty)
    }

    func test_placeScreen_drawsOnTheBase_withMyPositionAndTheSharedControls() throws {
        let code = AppSourceGuard.stripComments(try source("Meeshy/Features/SharedLocation/Map/LocationPlaceMapScreen.swift"))
        XCTAssertTrue(code.contains("LocationMapCanvas("), "le lieu se dessine sur la base")
        XCTAssertTrue(code.contains("LocationMapControls("), "les contrôles de toutes les cartes")
        XCTAssertTrue(code.contains("LocationMapPinsLayer("), "ma position, dessinée comme sur les autres cartes")
        XCTAssertTrue(code.contains("LocationMapOwnPosition."), "ma position vient de la source partagée")
    }

    func test_noAppHost_opensTheSDKFullscreenMap() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
        let hosts = enumerator.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .filter { file in
                guard let text = try? String(contentsOf: file, encoding: .utf8) else { return false }
                return AppSourceGuard.stripComments(text).contains("LocationFullscreenView(")
            }
            .map(\.lastPathComponent)
        XCTAssertEqual(hosts, [], "un lieu s'ouvre en grand par LocationPlaceMapScreen, la forme « grand » de la base")
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }
}
