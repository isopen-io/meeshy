import XCTest
import MapKit
import MeeshyUI
@testable import Meeshy

/// **Sondage et Position EN LIGNE** (écran P5, #22112, #22785) : la page
/// courante du panneau est la seule à demander la position — une voisine
/// montée d'avance ne lève jamais la demande système —, et le sondage dit au
/// panneau quand un de ses champs tient le clavier.
@MainActor
final class ComposerInlinePollLocationTests: XCTestCase {

    private let tabs: [ComposerDrawerTab] = [.recents, .stickers, .poll, .location, .contact]

    func test_isCurrent_isTheSelectedTab_whileItIsServed() {
        XCTAssertTrue(ComposerDrawerPageRoute.isCurrent(.location, selection: .location, tabs: tabs))
        XCTAssertFalse(ComposerDrawerPageRoute.isCurrent(.location, selection: .poll, tabs: tabs),
                       "Position montée comme voisine du Sondage n'est pas la page courante")
    }

    /// Avant que le panneau n'écrive sa sélection, la page courante est le premier onglet servi.
    func test_isCurrent_withoutSelection_isTheFirstServedTab() {
        XCTAssertTrue(ComposerDrawerPageRoute.isCurrent(.recents, selection: nil, tabs: tabs))
        XCTAssertFalse(ComposerDrawerPageRoute.isCurrent(.location, selection: nil, tabs: tabs))
        XCTAssertTrue(ComposerDrawerPageRoute.isCurrent(.recents, selection: .gallery, tabs: tabs),
                      "un onglet qui n'est plus servi rend la main au premier")
    }

    func test_locationPermission_inline_isAskedOnlyByTheCurrentPage() {
        XCTAssertFalse(LocationPickerOffer.asksPermission(inline: true, isCurrentPage: false))
        XCTAssertTrue(LocationPickerOffer.asksPermission(inline: true, isCurrentPage: true))
    }

    func test_locationPermission_inASheet_isAskedAtOnce() {
        XCTAssertTrue(LocationPickerOffer.asksPermission(inline: false, isCurrentPage: false))
    }

    // MARK: - Le sondage cède au clavier, « Envoyer » ne flotte plus

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Meeshy")
        return AppSourceGuard.stripComments(try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8))
    }

    func test_pollInline_reportsItsFieldFocus_andSendsWithTheKitButton() throws {
        let poll = try source("Features/Main/Views/PollComposeSheet.swift")
        XCTAssertTrue(poll.contains("panelFieldFocus?(field != nil)"), "un champ du sondage fait céder le panneau")
        XCTAssertTrue(poll.contains("MeeshyButton(PollComposeCopy.sendPoll"), "« Envoyer le sondage » est le bouton du kit")
        XCTAssertFalse(poll.contains("safeAreaInset(edge: .bottom)"), "« Envoyer » ne flotte plus sur le formulaire")
        XCTAssertTrue(poll.contains("if !current { focused = nil }"),
                      "quitter l'onglet rend le clavier : la page reste montée, son champ ne garde pas le focus")
    }

    func test_locationInline_reportsItsSearchFocus() throws {
        let location = try source("Features/Main/Components/LocationPickerView.swift")
        XCTAssertTrue(location.contains("panelFieldFocus?(focused)"), "la recherche d'un lieu fait céder le panneau")
        XCTAssertTrue(location.contains("if !current { searchFocused = false }"), "quitter l'onglet rend le clavier")
        XCTAssertTrue(location.contains("viewModel.listNearby(around: loc)"),
                      "les lieux proches partent du relevé remis — `userLocation` n'est pas encore écrit (willSet)")
    }

    // MARK: - Deux « Envoyer » ne se confondent plus

    /// Le Sondage montré porte son envoi : la rangée ne pose pas le sien à côté
    /// (#23001), VoiceOver n'a qu'un « Envoyer » à lire.
    func test_pollShown_rowPosesNoSecondSend() {
        XCTAssertTrue(ComposerAddPanelVerbLaw.pageSendsItself(.poll))
        XCTAssertFalse(ComposerTrailingSlot.items(isRecording: false, hasSticker: true, keyboardShown: false, hasContent: true,
                                                  pageSendsItself: true).contains(.send))
    }

    // MARK: - Les lieux proches ne sont pas des résultats de recherche

    private func place(_ name: String, latitude: Double) -> MKMapItem {
        let item = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: latitude, longitude: 2.35)))
        item.name = name
        return item
    }

    func test_nearbyPlaces_neverOverwriteSearchResults() {
        let model = LocationPickerModel()
        let typed = place("Gare", latitude: 48.88)
        model.searchResults = [typed]
        model.receive([place("Café", latitude: 48.86)], from: CLLocation(latitude: 48.86, longitude: 2.35), into: .nearby)
        XCTAssertEqual(model.searchResults, [typed], "les lieux proches n'écrasent pas une recherche en cours")
        XCTAssertEqual(model.nearbyPlaces.map(\.name), ["Café"])
    }

    func test_nearbyPlaces_nearestFirst_andSurviveAPickedResult() {
        let model = LocationPickerModel()
        model.receive([place("Loin", latitude: 48.90), place("Près", latitude: 48.861)],
                      from: CLLocation(latitude: 48.86, longitude: 2.35), into: .nearby)
        model.searchResults.removeAll()
        XCTAssertEqual(model.nearbyPlaces.map(\.name), ["Près", "Loin"], "choisir un résultat ne vide pas les lieux proches")
    }
}
