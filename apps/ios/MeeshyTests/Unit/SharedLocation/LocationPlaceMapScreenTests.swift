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

    /// #24950 : un lieu partagé ouvre LA carte unifiée, par la porte ; l'écran d'avant n'est plus que son repli.
    func test_placeScreen_opensTheUnifiedMap_throughTheDoor() throws {
        let code = AppSourceGuard.stripComments(try source("Meeshy/Features/SharedLocation/Map/LocationPlaceMapScreen.swift"))
        XCTAssertTrue(code.contains("UnifiedMapOpening.sharedPlace("), "le lieu se remet à la carte unifiée")
        XCTAssertTrue(code.contains("UnifiedMapDoor.destination("), "la porte décide, pas l'écran")
        XCTAssertTrue(code.contains("UnifiedMapScreen(opening: opening, isPresented: true)"))
        XCTAssertTrue(code.contains("LocationPlaceLegacyMap("), "l'écran d'avant reste le repli")
    }

    func test_unifiedMap_drawsTheSharedPlace_andOpensItsCard() throws {
        let stage = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift"))
        XCTAssertTrue(stage.contains("UnifiedMapSharedPlacePin("), "l'épingle du lieu est posée sur la carte")
        XCTAssertTrue(stage.contains("UnifiedMapSharedPlaceCard("), "sa fiche est montée")
        XCTAssertTrue(stage.contains("if opening.sharedPlace != nil { actions.sheet = .place }"),
                      "la fiche s'ouvre d'entrée")
        let card = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/UnifiedMapSharedPlaceCard.swift"))
        XCTAssertTrue(card.contains("LocationPlaceMapCopy.openInMaps"), "« Ouvrir dans Plans » reste offert")
        XCTAssertTrue(card.contains("DirectionsLauncher.shared.start("), "« Itinéraire » reste offert")
        XCTAssertTrue(card.contains("presentationBackgroundInteraction(.enabled)"),
                      "la fiche posée ne fige ni le rail ni « ma position »")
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
