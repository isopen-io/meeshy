import XCTest
import Combine
import MeeshySDK
@testable import Meeshy

/// Ce qui se montre de la distance d'un Sang (#18752), la règle des trois plateformes : rien sans état, rien passé
/// `expiresAt` ; le serveur a déjà arrondi, le client écrit `meters` dans l'unité de son palier, au format de nombres de
/// la langue du lecteur — virgule décimale en français, point en anglais —, au dixième sous 10 km, en kilomètres entiers
/// au-delà, et « tout près » sans chiffre. Les attendus de nombres sont lus sous une locale ÉPINGLÉE ; ceux des phrases,
/// dans le catalogue de la langue courante.
@MainActor
final class BloodDistanceDisplayTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    private let fr = Locale(identifier: "fr_FR")
    private let en = Locale(identifier: "en_US")

    private func state(expiresIn: TimeInterval) -> BloodDistanceState {
        BloodDistanceState(userId: "peer", distance: BloodDistanceValue(meters: 3_200, bucket: .km),
                           measuredAt: t0.addingTimeInterval(-600), expiresAt: t0.addingTimeInterval(expiresIn))
    }

    private func figure(_ meters: Int, _ bucket: BloodDistanceBucket, locale: Locale, spelledOut: Bool = false) -> String? {
        BloodDistanceDisplay.figure(of: BloodDistanceValue(meters: meters, bucket: bucket), spelledOut: spelledOut, locale: locale)
    }

    func test_visible_nothingWithoutAState_orPastItsExpiry() {
        XCTAssertNil(BloodDistanceDisplay.visible(nil, at: t0))
        XCTAssertNil(BloodDistanceDisplay.visible(state(expiresIn: 0), at: t0))
        XCTAssertEqual(BloodDistanceDisplay.visible(state(expiresIn: 60), at: t0), state(expiresIn: 60))
    }

    func test_figure_kilometersUnderTen_haveOneDecimal_inTheReadersNumberFormat() throws {
        let french = try XCTUnwrap(figure(3_200, .km, locale: fr))
        let english = try XCTUnwrap(figure(3_200, .km, locale: en))
        XCTAssertTrue(french.contains("3,2"), french)
        XCTAssertFalse(french.contains("3.2"), french)
        XCTAssertTrue(english.contains("3.2"), english)
        XCTAssertTrue(english.contains("km"), english)
    }

    func test_figure_fromTenKilometers_isWholeKilometers() throws {
        let french = try XCTUnwrap(figure(12_000, .km, locale: fr))
        XCTAssertTrue(french.contains("12"), french)
        XCTAssertFalse(french.contains(","), french)
    }

    func test_figure_meters_areWholeMeters_neverConverted() throws {
        let english = try XCTUnwrap(figure(400, .meters, locale: en))
        XCTAssertTrue(english.contains("400"), english)
        XCTAssertFalse(english.lowercased().contains("ft"), english)
        XCTAssertFalse(english.lowercased().contains("mi"), english)
    }

    func test_figure_kilometers_stayKilometers_evenInAMilesCountry() throws {
        let english = try XCTUnwrap(figure(3_200, .km, locale: en))
        XCTAssertFalse(english.lowercased().contains("mi"), english)
    }

    func test_figure_near_hasNoFigure() {
        XCTAssertNil(figure(0, .near, locale: fr))
    }

    func test_figure_spelledOut_namesTheUnit() throws {
        let spoken = try XCTUnwrap(figure(3_200, .km, locale: fr, spelledOut: true))
        XCTAssertTrue(spoken.contains("3,2"), spoken)
        XCTAssertTrue(spoken.contains("kilomètre"), spoken)
    }

    func test_line_writesTheFigureInTheCatalogSentence() throws {
        let written = try XCTUnwrap(figure(3_200, .km, locale: fr))
        let line = BloodDistanceWording.line(BloodDistanceValue(meters: 3_200, bucket: .km), locale: fr)
        let template = String(localized: "bloodDistance.away", defaultValue: "à %@", bundle: .main)
        XCTAssertEqual(line, String(format: template, locale: fr, written))
    }

    func test_line_near_isTheCatalogWord_withoutAFigure() {
        let line = BloodDistanceWording.line(BloodDistanceValue(meters: 0, bucket: .near), locale: fr)
        XCTAssertEqual(line, String(localized: "bloodDistance.near", defaultValue: "tout près", bundle: .main))
        XCTAssertNil(line.rangeOfCharacter(from: .decimalDigits))
    }

    func test_accessibilityLabel_namesThePersonAndSpellsTheUnitOut() {
        let label = BloodDistanceWording.accessibilityLabel(BloodDistanceValue(meters: 3_200, bucket: .km), name: "Awa", locale: fr)
        XCTAssertTrue(label.contains("Awa"), label)
        XCTAssertTrue(label.contains("3,2"), label)
        XCTAssertTrue(label.contains("kilomètre"), label)
        let near = BloodDistanceWording.accessibilityLabel(BloodDistanceValue(meters: 0, bucket: .near), name: "Awa", locale: fr)
        XCTAssertTrue(near.contains("Awa"), near)
    }

    func test_liveState_hidesAnExpiredState_andFollowsChanges() {
        let states = CurrentValueSubject<[String: BloodDistanceState], Never>([:])
        var received: [BloodDistanceState?] = []
        let watch = BloodDistanceLiveState.stream(of: "peer", in: states.eraseToAnyPublisher())
            .sink { received.append($0) }
        let live = BloodDistanceState(userId: "peer", distance: BloodDistanceValue(meters: 400, bucket: .meters),
                                      measuredAt: Date(), expiresAt: Date().addingTimeInterval(3_600))
        states.send(["peer": live])
        states.send(["peer": BloodDistanceState(userId: "peer", distance: live.distance, measuredAt: Date(),
                                                expiresAt: Date().addingTimeInterval(-1))])
        watch.cancel()
        XCTAssertEqual(received, [nil, live, nil])
    }
}
