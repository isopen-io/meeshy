import Combine
import CoreLocation
import XCTest
import MeeshySDK
@testable import Meeshy

/// Le modèle de la carte unifiée (#21324, planche `docs/product/carte-unifiee-vue-finale.html`) : le toucher choisit le
/// focus, le rail range les personnes, le fond et l'affichage se retiennent, ma position ne se demande jamais à
/// l'ouverture, et une couche en échec n'emporte pas l'autre.
@MainActor
final class UnifiedMapViewModelTests: XCTestCase {

    final class SnapshotSpy: @unchecked Sendable {
        struct Down: Error {}
        var served: [SharedLocationChanged] = []
        var fails = false
        var requests = 0
    }

    final class FakeLocation: NearbyLocationProviding, @unchecked Sendable {
        var authorizationStatus: CLAuthorizationStatus
        var coordinate: CLLocationCoordinate2D?
        var statusAfterPrompt: CLAuthorizationStatus?
        var holdsFix = false
        private(set) var authorizationRequestCount = 0
        private(set) var fixRequestCount = 0

        init(status: CLAuthorizationStatus, coordinate: CLLocationCoordinate2D? = nil) {
            self.authorizationStatus = status
            self.coordinate = coordinate
        }

        func requestAuthorization() {
            authorizationRequestCount += 1
            if let statusAfterPrompt { authorizationStatus = statusAfterPrompt }
        }

        func currentCoordinate() async -> CLLocationCoordinate2D? {
            fixRequestCount += 1
            while holdsFix {
                try? await Task.sleep(nanoseconds: 5_000_000)
            }
            return coordinate
        }
    }

    private struct Rig {
        let sut: UnifiedMapViewModel
        let live: SharedLocationsLive
        let spy: SnapshotSpy
        let service: FakeUnifiedDensityService
        let location: FakeLocation
        let network: FakeNetworkMonitor
        let defaults: UserDefaults
    }

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    private let paris = CLLocationCoordinate2D(latitude: 48.85, longitude: 2.35)

    private func makeDefaults() -> UserDefaults {
        let suite = "unified-map-tests-\(UUID().uuidString)"
        return UserDefaults(suiteName: suite) ?? .standard
    }

    private func makeRig(
        entry: UnifiedMapEntry = .chats,
        people: [CirclePerson] = [],
        location: FakeLocation = FakeLocation(status: .notDetermined),
        network: FakeNetworkMonitor = FakeNetworkMonitor(isOnline: true),
        defaults: UserDefaults? = nil
    ) -> Rig {
        let spy = SnapshotSpy()
        let now = t0
        let live = SharedLocationsLive(
            viewerId: { "me" },
            snapshot: { _ in
                spy.requests += 1
                if spy.fails { throw SnapshotSpy.Down() }
                return spy.served
            },
            changedEvents: Empty().eraseToAnyPublisher(),
            endedEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher(),
            now: { now }
        )
        let peopleModel = SharedLocationsMapViewModel(
            live: live,
            people: FakeCirclePeople(people),
            presence: { _ in nil },
            calm: .milliseconds(20)
        )
        let service = FakeUnifiedDensityService()
        let density = UnifiedMapDensityLoader(service: service, store: UnifiedMapDensityStore(), calm: .milliseconds(20))
        let defaults = defaults ?? makeDefaults()
        let sut = UnifiedMapViewModel(
            entry: entry,
            people: peopleModel,
            density: density,
            publications: UnifiedMapPublicationsLoader(service: service, store: UnifiedMapPublicationsStore(),
                                                       calm: .milliseconds(20)),
            zonePublications: UnifiedMapPublicationsLoader(service: service, store: UnifiedMapPublicationsStore(),
                                                           calm: .milliseconds(20)),
            location: location,
            network: network,
            preferences: UnifiedMapDefaultsPreferences(defaults: defaults)
        )
        return Rig(sut: sut, live: live, spy: spy, service: service, location: location, network: network,
                   defaults: defaults)
    }

    private func served(
        _ userId: String,
        latitude: Double = 48.85,
        longitude: Double = 2.35,
        circle: RelationLevel? = nil
    ) -> SharedLocationChanged {
        SharedLocationChanged(
            userId: userId, latitude: latitude, longitude: longitude, precision: .exact, radiusMeters: 25,
            updatedAt: t0, expiresAt: t0.addingTimeInterval(3600), circle: circle
        )
    }

    private func person(_ id: String, _ name: String) -> CirclePerson {
        CirclePerson(id: id, name: name, username: nil, avatarURL: nil)
    }

    private func waitUntil(_ condition: @escaping @MainActor () -> Bool) async -> Bool {
        await UnifiedMapFixtures.waitUntil(condition)
    }

    // MARK: - L'entrée et le toucher

    func test_init_entryPerson_focusesFriendsAndSelectsPerson() {
        let rig = makeRig(entry: .person(id: "alice"))

        XCTAssertEqual(rig.sut.focus, .friends)
        XCTAssertEqual(rig.sut.selectedPersonId, "alice")
    }

    func test_init_entryFeed_focusesPublications() {
        let rig = makeRig(entry: .feed)

        XCTAssertEqual(rig.sut.focus, .publications)
        XCTAssertNil(rig.sut.selectedPersonId)
    }

    func test_touched_denseZone_movesFocusToPublications() {
        let rig = makeRig(entry: .chats)

        rig.sut.touched(.denseZone)

        XCTAssertEqual(rig.sut.focus, .publications)
    }

    func test_touched_emptyMap_keepsFocus() {
        let rig = makeRig(entry: .feed)

        rig.sut.touched(.emptyMap)

        XCTAssertEqual(rig.sut.focus, .publications)
    }

    func test_touched_person_selectsPersonAndFocusesFriends() {
        let rig = makeRig(entry: .feed)
        rig.live.receive(served("alice"))

        rig.sut.touched(.person, personId: "alice")

        XCTAssertEqual(rig.sut.focus, .friends)
        XCTAssertEqual(rig.sut.selectedPersonId, "alice")
    }

    // MARK: - Le rail

    func test_rail_withKnownPosition_ordersNearestFirst() async {
        let rig = makeRig(location: FakeLocation(status: .authorizedWhenInUse, coordinate: paris))
        rig.spy.served = [
            served("far", latitude: 45.76, longitude: 4.83, circle: .blood),
            served("near", latitude: 48.86, longitude: 2.34, circle: .friend),
        ]

        await rig.sut.appeared()

        XCTAssertEqual(rig.sut.rail, ["near", "far"])
    }

    func test_locateMe_positionArrives_reordersRailNearestFirst() async {
        let location = FakeLocation(status: .notDetermined, coordinate: paris)
        location.statusAfterPrompt = .authorizedWhenInUse
        let rig = makeRig(location: location)
        rig.spy.served = [
            served("far", latitude: 45.76, longitude: 4.83, circle: .blood),
            served("near", latitude: 48.86, longitude: 2.34, circle: .friend),
        ]
        await rig.sut.appeared()
        XCTAssertEqual(rig.sut.rail, ["far", "near"], "sans position : par cercle")

        await rig.sut.locateMe()

        XCTAssertEqual(rig.sut.rail, ["near", "far"], "le rail se retrie quand ma position arrive")
    }

    func test_rail_withoutPosition_ordersByCircleThenName() async {
        let rig = makeRig(people: [person("b", "Bob"), person("a", "Alice"), person("z", "Zoé")])
        rig.live.receive(served("b", circle: .friend))
        rig.live.receive(served("a", circle: .friend))
        rig.live.receive(served("z", circle: .blood))

        let named = await waitUntil { rig.sut.rail == ["z", "a", "b"] }

        XCTAssertTrue(named, "Sang d'abord, puis par nom : \(rig.sut.rail)")
    }

    func test_step_next_selectsTheNeighbor() {
        let rig = makeRig(entry: .person(id: "a"))
        rig.live.receive(served("a", circle: .blood))
        rig.live.receive(served("b", circle: .friend))

        rig.sut.step(.next)

        XCTAssertEqual(rig.sut.selectedPersonId, "b")
    }

    func test_step_atRailEnd_keepsSelection() {
        let rig = makeRig(entry: .person(id: "b"))
        rig.live.receive(served("a", circle: .blood))
        rig.live.receive(served("b", circle: .friend))

        rig.sut.step(.next)

        XCTAssertEqual(rig.sut.selectedPersonId, "b")
    }

    func test_touchedMap_emptyPlace_deselectsAndKeepsFocus() {
        let rig = makeRig(entry: .person(id: "alice"))
        rig.live.receive(served("alice"))

        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10, longitude: 10))

        XCTAssertNil(rig.sut.selectedPersonId, "toucher la carte à vide désélectionne")
        XCTAssertEqual(rig.sut.focus, .friends)
    }

    func test_deselect_clearsSelectionAndKeepsFocus() {
        let rig = makeRig(entry: .person(id: "alice"))
        rig.live.receive(served("alice"))

        rig.sut.deselect()

        XCTAssertNil(rig.sut.selectedPersonId)
        XCTAssertEqual(rig.sut.focus, .friends)
    }

    func test_touched_rail_fliesToThePersonWithANewToken() {
        let rig = makeRig(entry: .feed)
        rig.live.receive(served("alice", latitude: 45.76, longitude: 4.83))
        let before = rig.sut.peopleFocus?.token ?? 0

        rig.sut.touched(.rail, personId: "alice")

        XCTAssertEqual(rig.sut.peopleFocus?.token, before + 1)
        XCTAssertEqual(rig.sut.peopleFocus?.region.centerLatitude ?? 0, 45.76, accuracy: 0.01)
    }

    func test_touched_samePersonTwice_fliesAgain() {
        let rig = makeRig(entry: .chats)
        rig.live.receive(served("alice"))
        rig.sut.touched(.person, personId: "alice")
        let first = rig.sut.peopleFocus?.token ?? 0

        rig.sut.touched(.person, personId: "alice")

        XCTAssertEqual(rig.sut.peopleFocus?.token, first + 1, "la carte a pu être déplacée entre-temps")
    }

    func test_step_next_fliesToTheNeighbor() {
        let rig = makeRig(entry: .person(id: "a"))
        rig.live.receive(served("a", latitude: 48.85, circle: .blood))
        rig.live.receive(served("b", latitude: 43.3, circle: .friend))

        rig.sut.step(.next)

        XCTAssertEqual(rig.sut.peopleFocus?.region.centerLatitude ?? 0, 43.3, accuracy: 0.01)
    }

    /// Balayer la rangée de fiches (#24116) : la carte vient SUR la personne, seule, et le vol est élastique.
    func test_swiped_choosesHer_centresTheMapOnHerAlone_andSprings() async {
        let rig = makeRig(entry: .chats, location: FakeLocation(status: .authorizedWhenInUse, coordinate: paris))
        await rig.sut.appeared()
        rig.live.receive(served("alice", latitude: 45.76, longitude: 4.83))

        rig.sut.swiped(to: "alice")

        XCTAssertEqual(rig.sut.selectedPersonId, "alice")
        XCTAssertEqual(rig.sut.focus, .friends)
        XCTAssertEqual(rig.sut.peopleFocus?.region.centerLatitude ?? 0, 45.76, accuracy: 0.001)
        XCTAssertEqual(rig.sut.peopleFocus?.region.centerLongitude ?? 0, 4.83, accuracy: 0.001)
        XCTAssertEqual(rig.sut.peopleFocus?.springs, true)
    }

    func test_touched_rail_framesHerAndMe_withoutSpring() async {
        let rig = makeRig(entry: .chats, location: FakeLocation(status: .authorizedWhenInUse, coordinate: paris))
        await rig.sut.appeared()
        rig.live.receive(served("alice", latitude: 45.76, longitude: 4.83))

        rig.sut.touched(.rail, personId: "alice")

        XCTAssertGreaterThan(rig.sut.peopleFocus?.region.centerLatitude ?? 0, 46, "la carte nous montre tous les deux")
        XCTAssertEqual(rig.sut.peopleFocus?.springs, false)
    }

    func test_touched_personWithoutServedPosition_fliesNowhere() {
        let rig = makeRig(entry: .chats)

        rig.sut.touched(.rail, personId: "ghost")

        XCTAssertNil(rig.sut.peopleFocus)
    }

    func test_init_entryPerson_fliesToHerOnceHerPositionIsKnown() {
        let rig = makeRig(entry: .person(id: "alice"))
        XCTAssertNil(rig.sut.peopleFocus)

        rig.live.receive(served("alice", latitude: 45.76, longitude: 4.83))

        XCTAssertEqual(rig.sut.peopleFocus?.region.centerLatitude ?? 0, 45.76, accuracy: 0.01)
    }

    // MARK: - La personne choisie

    func test_init_entryPerson_coldStore_keepsSelectionUntilFirstSnapshot() {
        let rig = makeRig(entry: .person(id: "alice"))

        rig.live.receive(served("bob"))

        XCTAssertEqual(rig.sut.selectedPersonId, "alice", "magasin froid : la personne d'entrée attend le premier relevé")
    }

    func test_appeared_selectedPersonNotServed_clearsSelection() async {
        let rig = makeRig(entry: .person(id: "alice"))
        rig.spy.served = [served("bob")]

        await rig.sut.appeared()

        XCTAssertNil(rig.sut.selectedPersonId, "le monde fait foi : elle ne partage plus")
    }

    func test_appeared_peopleFail_keepsEntrySelection() async {
        let rig = makeRig(entry: .person(id: "alice"))
        rig.spy.fails = true

        await rig.sut.appeared()

        XCTAssertEqual(rig.sut.selectedPersonId, "alice")
    }

    func test_selectedPerson_whenShareEnds_isCleared() {
        let rig = makeRig(entry: .person(id: "alice"))
        rig.live.receive(served("alice"))

        rig.live.clear("alice")

        XCTAssertNil(rig.sut.selectedPersonId)
    }

    // MARK: - Ce qui se retient

    func test_cycleStyle_persistsAcrossInstances() {
        let defaults = makeDefaults()
        let first = makeRig(defaults: defaults)

        first.sut.cycleStyle()

        XCTAssertEqual(first.sut.style, .satellite)
        XCTAssertEqual(makeRig(defaults: defaults).sut.style, .satellite)
    }

    func test_cyclePublicationMode_persistsAcrossInstances() {
        let defaults = makeDefaults()
        let first = makeRig(defaults: defaults)

        first.sut.cyclePublicationMode()

        XCTAssertEqual(first.sut.publicationMode, .pins)
        XCTAssertEqual(makeRig(defaults: defaults).sut.publicationMode, .pins)
    }

    /// Le bouton d'affichage est un toucher côté publications : sans lui, passer en liste depuis le côté amis avec une
    /// personne choisie ne montrerait rien (sa fiche garde le bas de l'écran).
    func test_cyclePublicationMode_fromFriendsFocus_movesFocusToPublications() {
        let rig = makeRig(entry: .chats)
        XCTAssertEqual(rig.sut.focus, .friends)

        rig.sut.cyclePublicationMode()

        XCTAssertEqual(rig.sut.focus, .publications)
    }

    func test_init_unknownStoredValues_fallBackToPlanAndDensity() {
        let defaults = makeDefaults()
        defaults.set("hologramme", forKey: UnifiedMapDefaultsPreferences.styleKey)
        defaults.set("nuage", forKey: UnifiedMapDefaultsPreferences.publicationModeKey)

        let rig = makeRig(defaults: defaults)

        XCTAssertEqual(rig.sut.style, .standard)
        XCTAssertEqual(rig.sut.publicationMode, .density)
    }

    // MARK: - Les types allumés

    func test_toggle_kind_removesItFromTheLitKindsAndRenormalizesPeak() async {
        let rig = makeRig()
        rig.service.cellsByLatitude[10] = [UnifiedMapFixtures.typed(10, post: 9, reel: 2)]
        rig.sut.frameChanged(UnifiedMapFixtures.frame(10))
        _ = await waitUntil { rig.sut.publicationsState == .loaded }
        XCTAssertEqual(rig.sut.peak, 11)

        rig.sut.toggle(.post)

        XCTAssertEqual(rig.sut.enabledKinds, [.reel, .story])
        XCTAssertEqual(rig.sut.peak, 2)
    }

    func test_toggle_lastEnabledKind_staysEnabled() {
        let rig = makeRig()
        rig.sut.toggle(.post)
        rig.sut.toggle(.reel)

        rig.sut.toggle(.story)

        XCTAssertEqual(rig.sut.enabledKinds, [.story])
    }

    func test_peak_maskedCells_neverCount() async {
        let rig = makeRig()
        rig.service.cellsByLatitude[10] = [NearbyDensityCell(cellLat: 10, cellLng: 2, count: 1)]

        rig.sut.frameChanged(UnifiedMapFixtures.frame(10))
        _ = await waitUntil { rig.sut.publicationsState == .loaded }

        XCTAssertEqual(rig.sut.cells.count, 1)
        XCTAssertEqual(rig.sut.peak, 0, "le compte d'une cellule masquée ne se dit jamais")
    }

    // MARK: - Ma position

    func test_appeared_authorizationNotDetermined_neverRequestsAuthorization() async {
        let rig = makeRig(location: FakeLocation(status: .notDetermined, coordinate: paris))

        await rig.sut.appeared()

        XCTAssertEqual(rig.location.authorizationRequestCount, 0)
        XCTAssertEqual(rig.location.fixRequestCount, 0, "aucun relevé tant que rien n'est accordé")
        XCTAssertNil(rig.sut.myPosition)
    }

    func test_appeared_authorized_publishesMyPosition() async {
        let rig = makeRig(location: FakeLocation(status: .authorizedWhenInUse, coordinate: paris))

        await rig.sut.appeared()

        XCTAssertEqual(rig.sut.myPosition, UnifiedMapPoint(latitude: 48.85, longitude: 2.35))
        XCTAssertEqual(rig.location.authorizationRequestCount, 0)
    }

    func test_locateMe_notDetermined_requestsAuthorizationThenPublishes() async {
        let location = FakeLocation(status: .notDetermined, coordinate: paris)
        location.statusAfterPrompt = .authorizedWhenInUse
        let rig = makeRig(location: location)

        await rig.sut.locateMe()

        XCTAssertEqual(location.authorizationRequestCount, 1)
        XCTAssertEqual(rig.sut.myPosition, UnifiedMapPoint(latitude: 48.85, longitude: 2.35))
        XCTAssertFalse(rig.sut.isLocationRefused)
    }

    func test_locateMe_denied_saysRefusedWithoutAsking() async {
        let rig = makeRig(location: FakeLocation(status: .denied, coordinate: paris))

        await rig.sut.locateMe()

        XCTAssertTrue(rig.sut.isLocationRefused)
        XCTAssertNil(rig.sut.myPosition)
        XCTAssertEqual(rig.location.authorizationRequestCount, 0)
        XCTAssertEqual(rig.location.fixRequestCount, 0)
    }

    func test_appeared_fixPending_loadsPeopleWithoutWaitingForIt() async {
        let location = FakeLocation(status: .authorizedWhenInUse, coordinate: paris)
        location.holdsFix = true
        let rig = makeRig(location: location)
        rig.spy.served = [served("alice")]

        let opening = Task { await rig.sut.appeared() }
        let reached = await waitUntil { rig.sut.peopleState == .loaded }

        XCTAssertTrue(reached, "un relevé GPS qui tarde ne retient pas le rattrapage des positions")
        XCTAssertNil(rig.sut.myPosition)
        location.holdsFix = false
        await opening.value
        XCTAssertEqual(rig.sut.myPosition, UnifiedMapPoint(latitude: 48.85, longitude: 2.35))
    }

    // MARK: - La maille des cellules peintes

    func test_frameChanged_loaded_publishesTheMeshOfThePaintedCells() async {
        let rig = makeRig()
        rig.service.cellsByLatitude[10] = [UnifiedMapFixtures.typed(10, post: 4)]
        XCTAssertNil(rig.sut.cellSize)

        rig.sut.frameChanged(UnifiedMapFixtures.frame(10, radiusKm: 25))
        _ = await waitUntil { rig.sut.publicationsState == .loaded }

        XCTAssertEqual(rig.sut.cellSize, .city)
    }

    // MARK: - Une couche en échec n'emporte pas l'autre

    func test_frameChanged_densityFails_keepsPeopleAndSetsPublicationsError() async {
        let rig = makeRig()
        rig.spy.served = [served("alice")]
        rig.service.fails = true
        await rig.sut.appeared()

        rig.sut.frameChanged(UnifiedMapFixtures.frame(10))

        let failed = await waitUntil { rig.sut.publicationsState == .error(UnifiedMapLayer.publications.rawValue) }
        XCTAssertTrue(failed)
        XCTAssertEqual(rig.sut.peopleState, .loaded)
        XCTAssertEqual(rig.sut.people.pins.map(\.id), ["alice"])
    }

    func test_appeared_peopleFails_keepsCellsAndSetsPeopleError() async {
        let rig = makeRig()
        rig.service.cellsByLatitude[10] = [UnifiedMapFixtures.typed(10, post: 4)]
        rig.sut.frameChanged(UnifiedMapFixtures.frame(10))
        _ = await waitUntil { rig.sut.publicationsState == .loaded }
        rig.spy.fails = true

        await rig.sut.appeared()

        XCTAssertEqual(rig.sut.peopleState, .error(UnifiedMapLayer.people.rawValue))
        XCTAssertEqual(rig.sut.publicationsState, .loaded)
        XCTAssertEqual(rig.sut.cells.map(\.latitude), [10])
    }

    func test_retry_people_afterFailure_reachesLoaded() async {
        let rig = makeRig()
        rig.spy.fails = true
        await rig.sut.appeared()
        rig.spy.fails = false
        rig.spy.served = [served("alice")]

        await rig.sut.retry(.people)

        XCTAssertEqual(rig.sut.peopleState, .loaded)
        XCTAssertEqual(rig.sut.people.pins.map(\.id), ["alice"])
    }

    // MARK: - Hors ligne

    func test_appeared_offline_servesKnownPeopleWithoutNetwork() async {
        let rig = makeRig(network: FakeNetworkMonitor(isOnline: false))
        rig.live.receive(served("alice"))

        await rig.sut.appeared()
        rig.sut.frameChanged(UnifiedMapFixtures.frame(10))
        try? await Task.sleep(nanoseconds: 80_000_000)

        XCTAssertTrue(rig.sut.isOffline)
        XCTAssertEqual(rig.sut.peopleState, .offline)
        XCTAssertEqual(rig.sut.publicationsState, .offline)
        XCTAssertEqual(rig.spy.requests, 0)
        XCTAssertTrue(rig.service.requestedLatitudes.isEmpty)
        XCTAssertEqual(rig.sut.people.pins.map(\.id), ["alice"])
    }

    func test_offlineTransition_deliveredOffMain_setsOfflineWithoutTrap() async {
        let rig = makeRig()
        let network = rig.network

        DispatchQueue.global(qos: .utility).async {
            network.offlineTransitions.send(true)
        }

        let offline = await waitUntil { rig.sut.isOffline }
        XCTAssertTrue(offline)
    }

    func test_backOnline_reloadsCurrentFrameAndPeople() async {
        let rig = makeRig(network: FakeNetworkMonitor(isOnline: false))
        rig.service.cellsByLatitude[10] = [UnifiedMapFixtures.typed(10, post: 4)]
        rig.spy.served = [served("alice")]
        await rig.sut.appeared()
        rig.sut.frameChanged(UnifiedMapFixtures.frame(10))
        let network = rig.network

        network.isOnline = true
        DispatchQueue.global(qos: .utility).async {
            network.offlineTransitions.send(false)
        }

        let reloaded = await waitUntil {
            !rig.sut.isOffline && rig.sut.publicationsState == .loaded && rig.sut.peopleState == .loaded
        }
        XCTAssertTrue(reloaded)
        XCTAssertEqual(rig.sut.cells.map(\.latitude), [10])
        XCTAssertEqual(rig.sut.people.pins.map(\.id), ["alice"])
    }

    func test_reachability_sameStateReemitted_neverReloads() async {
        let rig = makeRig()
        rig.service.cellsByLatitude[10] = [UnifiedMapFixtures.typed(10, post: 4)]
        rig.spy.served = [served("alice")]
        await rig.sut.appeared()
        rig.sut.frameChanged(UnifiedMapFixtures.frame(10))
        _ = await waitUntil { rig.sut.publicationsState == .loaded }
        _ = await waitUntil { rig.spy.requests == 2 }
        let settled = rig.spy.requests
        let network = rig.network

        DispatchQueue.global(qos: .utility).async {
            network.offlineTransitions.send(false)
            network.offlineTransitions.send(true)
        }

        let offline = await waitUntil { rig.sut.isOffline }
        XCTAssertTrue(offline)
        XCTAssertEqual(settled, 2, "l'ouverture puis le cadre : un rattrapage chacun")
        XCTAssertEqual(rig.spy.requests, settled, "« en ligne » redit à l'ouverture ne rejoue pas le rattrapage")
        XCTAssertEqual(rig.service.requestedLatitudes, [10], "ni la densité du cadre")
    }
}
