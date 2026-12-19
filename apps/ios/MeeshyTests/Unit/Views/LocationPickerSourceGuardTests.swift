import XCTest
@testable import Meeshy

/// Deux régressions visuelles que rien d'autre n'attrape.
///
/// Une troisième garde — « `onSelect` ne reçoit jamais `selectedPlace` brut » —
/// a été écartée : c'est une assertion sur le TEXTE du source, que le moindre
/// `extract` casse sans qu'aucun comportement ne change.
/// `LocationPickerModelTests` couvre la même propriété par le comportement.
final class LocationPickerSourceGuardTests: XCTestCase {

    private func pickerSource() throws -> String {
        // 4 remontées : le fichier lui-même, puis Views/, Unit/, MeeshyTests/ —
        // ce qui laisse `apps/ios/`.
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Views
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent("Meeshy/Features/Main/Components/LocationPickerView.swift")
        let card = url.deletingLastPathComponent().appendingPathComponent("LocationPickerBottomCard.swift")
        return try String(contentsOf: url, encoding: .utf8) + "\n" + String(contentsOf: card, encoding: .utf8)
    }

    /// Commentaires retirés : une mention de `MapUserLocationButton` dans une
    /// explication du POURQUOI ne doit pas faire échouer la garde.
    private func strippingComments(_ source: String) -> String {
        source
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { line -> String in
                guard let range = line.range(of: "//") else { return String(line) }
                return String(line[line.startIndex..<range.lowerBound])
            }
            .joined(separator: "\n")
    }

    /// Le `MapUserLocationButton` système se rend en haut-trailing, SOUS la
    /// barre de recherche flottante, où il est inatteignable — c'est le défaut
    /// signalé sur la capture du 2026-08-09. Le picker pose son propre bouton.
    func test_picker_nUtilisePlusLeBoutonDeLocalisationSysteme() throws {
        let source = strippingComments(try pickerSource())

        XCTAssertFalse(
            source.contains("MapUserLocationButton"),
            "le picker doit poser son propre contrôle de recentrage, pas celui de mapControls"
        )
    }

    /// « Ma position » de la carte du bas faisait doublon avec le contrôle de
    /// recentrage. Un seul survit.
    func test_picker_nAPlusDeBoutonMaPositionDansLaCarteDuBas() throws {
        let source = strippingComments(try pickerSource())

        XCTAssertFalse(
            source.contains("location.my-position"),
            "le bouton « Ma position » a été remplacé par le contrôle de recentrage flottant"
        )
    }

    /// La forme « choix » de la carte commune (#24906) : le sélecteur dessine sur la base `LocationMapCanvas`, avec
    /// les contrôles de toutes les cartes — plus sur la carte SwiftUI du SDK.
    func test_picker_dessineSurLaBaseCommune() throws {
        let source = strippingComments(try pickerSource())

        XCTAssertTrue(source.contains("LocationMapCanvas("), "le sélecteur dessine sur la base commune")
        XCTAssertTrue(source.contains("LocationMapControls("), "avec les contrôles de toutes les cartes")
        XCTAssertFalse(source.contains("AdaptiveInteractiveMap("), "plus de carte SwiftUI à part")
    }

    /// #24950 : la carte du choix montre moi (mon avatar) et, à la demande, mes amis — par la couche d'épingles de
    /// toutes les cartes, qui ne prend aucun toucher (la carte glisse sous le pin).
    func test_picker_montreMoiEtMesAmisALaDemande() throws {
        let source = strippingComments(try pickerSource())
        XCTAssertTrue(source.contains("LocationPickerPeopleLayer("), "la couche des personnes est montée")
        XCTAssertTrue(source.contains("showsFriends.toggle()"), "un bouton montre ou masque mes amis")

        let layerURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/LocationPickerPeopleLayer.swift")
        let layer = strippingComments(try String(contentsOf: layerURL, encoding: .utf8))
        XCTAssertTrue(layer.contains("LocationMapPinsLayer("), "les épingles de toutes les cartes")
        XCTAssertTrue(layer.contains(".allowsHitTesting(false)"), "la carte reste déplaçable sous les épingles")
    }

    /// #24950 : toute carte habille moi et mes amis comme la carte unifiée — mon avatar, mon décor et ma batterie,
    /// le décor de mes amis — même quand l'hôte ne passe rien ; la mini-carte d'une dernière position connue me pose.
    func test_touteCarte_mePoseHabille_etHabilleMesAmis() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let layer = strippingComments(try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/SharedLocation/Map/LocationMapPinsLayer.swift"), encoding: .utf8))
        XCTAssertTrue(layer.contains("meFace ?? UnifiedMapPersonFace.mine("), "mon visage par défaut")
        XCTAssertTrue(layer.contains("meBattery ?? deviceBattery.battery"), "ma batterie par défaut")
        XCTAssertTrue(layer.contains("dress ?? .served(pins)"), "l'habit de mes amis par défaut")

        let known = strippingComments(try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/Contacts/FriendPreviewKnownMap.swift"), encoding: .utf8))
        XCTAssertTrue(known.contains("LocationMapPinsLayer(viewport: viewport, pins: [], me: me)"),
                      "la mini-carte d'une dernière position connue me pose")
    }

    func test_picker_amisMasquesALOuverture_etRienSansDemande() {
        XCTAssertFalse(LocationPickerPeopleLaw.showsFriendsAtOpening)
        XCTAssertEqual(LocationPickerPeopleLaw.shownPins(["a", "b"], showsFriends: false), [])
        XCTAssertEqual(LocationPickerPeopleLaw.shownPins(["a", "b"], showsFriends: true), ["a", "b"])
        XCTAssertNotEqual(LocationPickerPeopleLaw.symbol(showsFriends: true),
                          LocationPickerPeopleLaw.symbol(showsFriends: false))
    }
}
