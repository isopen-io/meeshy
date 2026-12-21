import XCTest
import MeeshySDK
@testable import Meeshy

/// La caméra de la carte unifiée (#21326) : UN cadrage d'ouverture, choisi par l'entrée (le lieu, la personne, moi, mes
/// proches), qui ne rejoue jamais ; puis chaque choix explicite (une personne, « ma position ») rejoue, même répété.
@MainActor
final class UnifiedMapCameraTests: XCTestCase {

    private let paris = UnifiedMapPoint(latitude: 48.85, longitude: 2.35)
    private let dakar = UnifiedMapPoint(latitude: 14.69, longitude: -17.44)
    private let lyon = UnifiedMapPoint(latitude: 45.76, longitude: 4.84)

    private func flight(to point: UnifiedMapPoint, token: Int) -> LocationMapFocus {
        LocationMapFocus(region: LocationMapRegion(centerLatitude: point.latitude, centerLongitude: point.longitude,
                                                   latitudeDelta: 0.02, longitudeDelta: 0.02), token: token)
    }

    private func settled(_ opening: UnifiedMapOpening, me: UnifiedMapPoint? = nil, people: [UnifiedMapPoint] = [],
                         peopleAreSettled: Bool = false) -> UnifiedMapCamera {
        var camera = UnifiedMapCamera()
        camera.settle(opening: opening, me: me, people: people, peopleAreSettled: peopleAreSettled)
        return camera
    }

    private func assertCentered(_ camera: UnifiedMapCamera, on point: UnifiedMapPoint,
                                file: StaticString = #filePath, line: UInt = #line) {
        guard let region = camera.focus?.region else { return XCTFail("aucun cadrage", file: file, line: line) }
        XCTAssertEqual(region.centerLatitude, point.latitude, accuracy: 0.0001, file: file, line: line)
        XCTAssertEqual(region.centerLongitude, point.longitude, accuracy: 0.0001, file: file, line: line)
    }

    // MARK: - Le cadrage d'ouverture, par entrée

    // MARK: - La réserve du bas se mesure sur la carte réelle (#22231), le vol se tait sous « Réduire les animations »

    func test_clearance_measuredCard_reservesItsShareOfTheMap() {
        XCTAssertEqual(UnifiedMapCamera.clearance(occupied: 300, mapHeight: 600), 0.5, accuracy: 0.0001)
    }

    func test_clearance_tallCard_staysCappedSoTheMapRemains() {
        XCTAssertEqual(UnifiedMapCamera.clearance(occupied: 900, mapHeight: 600), UnifiedMapCamera.maximumClearance)
        XCTAssertLessThan(UnifiedMapCamera.maximumClearance, 1)
    }

    func test_clearance_notYetMeasured_fallsBackToTheFixedShare() {
        XCTAssertEqual(UnifiedMapCamera.clearance(occupied: 0, mapHeight: 600), UnifiedMapCamera.selfCardClearance)
        XCTAssertEqual(UnifiedMapCamera.clearance(occupied: 300, mapHeight: 0), UnifiedMapCamera.selfCardClearance)
    }

    func test_personChosen_reduceMotion_flightIsNotAnimated() {
        var camera = UnifiedMapCamera()

        camera.personChosen(flight(to: paris, token: 1), reduceMotion: true)

        XCTAssertEqual(camera.focus?.animated, false)
    }

    func test_grouped_framesEveryMemberOfTheGroup() {
        var camera = UnifiedMapCamera()

        camera.grouped([paris, lyon], reduceMotion: false)

        let region = camera.focus?.region
        XCTAssertNotNil(region)
        XCTAssertLessThan(region.map { abs($0.centerLatitude - (paris.latitude + lyon.latitude) / 2) } ?? 1, 0.01)
        XCTAssertGreaterThanOrEqual(region?.latitudeDelta ?? 0, abs(paris.latitude - lyon.latitude))
        XCTAssertEqual(camera.focus?.animated, true)
    }

    func test_grouped_reduceMotion_landsWithoutFlying() {
        var camera = UnifiedMapCamera()

        camera.grouped([paris, lyon], reduceMotion: true)

        XCTAssertEqual(camera.focus?.animated, false)
    }

    func test_personChosen_motionAllowed_flightIsAnimated() {
        var camera = UnifiedMapCamera()

        camera.personChosen(flight(to: paris, token: 1), reduceMotion: false)

        XCTAssertEqual(camera.focus?.animated, true)
    }

    func test_settle_placeOpening_framesTheCenter_notMyPeople() {
        let camera = settled(.place(RouteCoordinate(latitude: lyon.latitude, longitude: lyon.longitude)),
                             me: paris, people: [dakar])

        assertCentered(camera, on: lyon)
    }

    func test_settle_feedOpening_framesAroundMe_neverMyPeople() {
        let camera = settled(.feed, me: paris, people: [dakar], peopleAreSettled: true)

        assertCentered(camera, on: paris)
        XCTAssertLessThan(camera.focus?.region.latitudeDelta ?? 99, 1, "la carte des publications ne s'ouvre pas à l'échelle d'un continent")
    }

    func test_settle_feedOpening_withoutMyPosition_framesNothing() {
        XCTAssertNil(settled(.feed, people: [dakar], peopleAreSettled: true).focus)
    }

    func test_settle_peopleOpening_fitsEveryoneAndMe() {
        let camera = settled(.people, me: paris, people: [dakar])

        let region = camera.focus?.region
        XCTAssertGreaterThan(region?.latitudeDelta ?? 0, paris.latitude - dakar.latitude)
    }

    func test_settle_peopleOpening_nobodyYet_waitsForTheFirstReading() {
        XCTAssertNil(settled(.people, me: paris).focus)
    }

    func test_settle_peopleOpening_nobodyAfterTheReading_framesMe() {
        assertCentered(settled(.people, me: paris, peopleAreSettled: true), on: paris)
    }

    func test_settle_meOpening_framesMe_evenWithPeople() {
        assertCentered(settled(.me, me: paris, people: [dakar]), on: paris)
    }

    func test_settle_personOpening_waitsForHerFlight() {
        XCTAssertNil(settled(.person(userId: "lina", displayName: "Lina"), me: paris, people: [dakar]).focus)
    }

    func test_settle_personOpening_absentAfterTheReading_framesMe() {
        assertCentered(settled(.person(userId: "lina", displayName: "Lina"), me: paris, peopleAreSettled: true), on: paris)
    }

    // MARK: - Un seul cadrage automatique

    func test_settle_afterTheOpeningFrame_laterPeopleDoNotMoveTheMap() {
        var camera = settled(.place(RouteCoordinate(latitude: lyon.latitude, longitude: lyon.longitude)))
        let framed = camera.focus

        camera.settle(opening: .place(RouteCoordinate(latitude: lyon.latitude, longitude: lyon.longitude)),
                      me: paris, people: [dakar], peopleAreSettled: true)

        XCTAssertEqual(camera.focus, framed)
    }

    func test_settle_peopleOpening_secondReading_doesNotReframe() {
        var camera = settled(.people, people: [dakar])
        let framed = camera.focus

        camera.settle(opening: .people, me: paris, people: [dakar, lyon], peopleAreSettled: true)

        XCTAssertEqual(camera.focus, framed)
    }

    func test_personChosen_thenLatePeople_keepsThePerson() {
        var camera = UnifiedMapCamera()
        camera.personChosen(flight(to: lyon, token: 1))

        camera.settle(opening: .person(userId: "lina", displayName: "Lina"), me: paris, people: [dakar, lyon],
                      peopleAreSettled: true)

        assertCentered(camera, on: lyon)
    }

    // MARK: - Les choix explicites rejouent

    func test_personChosen_newFlight_tokenIncreases() {
        var camera = settled(.people, people: [dakar])
        let before = camera.focus?.token ?? 0

        camera.personChosen(flight(to: lyon, token: 1))

        assertCentered(camera, on: lyon)
        XCTAssertGreaterThan(camera.focus?.token ?? 0, before)
    }

    func test_personChosen_sameFlightSeenTwice_playsOnce() {
        var camera = UnifiedMapCamera()
        camera.personChosen(flight(to: lyon, token: 4))
        let played = camera.focus

        camera.personChosen(flight(to: lyon, token: 4))

        XCTAssertEqual(camera.focus, played)
    }

    func test_personChosen_samePersonChosenAgain_replays() {
        var camera = UnifiedMapCamera()
        camera.personChosen(flight(to: lyon, token: 4))
        let first = camera.focus?.token ?? 0

        camera.personChosen(flight(to: lyon, token: 5))

        XCTAssertGreaterThan(camera.focus?.token ?? 0, first)
    }

    func test_personChosen_nil_changesNothing() {
        var camera = settled(.me, me: paris)
        let framed = camera.focus

        camera.personChosen(nil)

        XCTAssertEqual(camera.focus, framed)
    }

    func test_located_twice_replaysEachTime() {
        var camera = UnifiedMapCamera()
        camera.located(paris)
        let first = camera.focus?.token ?? 0

        camera.located(paris)

        assertCentered(camera, on: paris)
        XCTAssertGreaterThan(camera.focus?.token ?? 0, first)
    }

    func test_located_beforeTheOpeningFrame_cancelsTheAutomaticOne() {
        var camera = UnifiedMapCamera()
        camera.located(paris)

        camera.settle(opening: .people, me: paris, people: [dakar], peopleAreSettled: true)

        assertCentered(camera, on: paris)
    }

    // MARK: - Le balayage des fiches amène la carte sur la personne, élastique (#24116)

    func test_personChosen_springyFlight_springs_unlessMotionIsReduced() {
        let springy = LocationMapFocus(region: flight(to: lyon, token: 1).region, token: 1, springs: true)
        var camera = UnifiedMapCamera()
        var calm = UnifiedMapCamera()

        camera.personChosen(springy)
        calm.personChosen(springy, reduceMotion: true)

        XCTAssertEqual(camera.focus?.springs, true)
        XCTAssertEqual(calm.focus?.springs, false, "« Réduire les animations » pose la carte sans ressort")
        XCTAssertEqual(calm.focus?.animated, false)
    }

    func test_personChosen_ordinaryFlight_doesNotSpring() {
        var camera = UnifiedMapCamera()

        camera.personChosen(flight(to: lyon, token: 1))

        XCTAssertEqual(camera.focus?.springs, false)
    }

    func test_located_bySwipingBackToMyCard_springs() {
        var camera = UnifiedMapCamera()

        camera.located(paris, springs: true)

        assertCentered(camera, on: paris)
        XCTAssertEqual(camera.focus?.springs, true)
    }

    func test_focusMotion_firstFramingNeverAnimates_aSpringOnlyWhenAsked() {
        XCTAssertEqual(LocationMapFocusMotion.of(animated: true, springs: true, isFirst: true), .none)
        XCTAssertEqual(LocationMapFocusMotion.of(animated: false, springs: true, isFirst: false), .none)
        XCTAssertEqual(LocationMapFocusMotion.of(animated: true, springs: false, isFirst: false), .standard)
        XCTAssertEqual(LocationMapFocusMotion.of(animated: true, springs: true, isFirst: false), .spring)
    }
}
