import Combine
import CoreLocation
import XCTest
import MeeshySDK
@testable import Meeshy

/// Les publications de la carte unifiée (#21324, vues P3 et P4) : une épingle ne se pose qu'au point que son auteur a
/// consenti, à la couleur de son type ; les épingles cèdent à la densité quand la vue est trop large pour les montrer
/// toutes ; une zone touchée ouvre ses publications, avec ou sans compte servi (#21598).
@MainActor
final class UnifiedMapPublicationsTests: XCTestCase {

    private struct Rig {
        let sut: UnifiedMapViewModel
        let service: FakeUnifiedDensityService
    }

    private let all = Set(PublicationKind.allCases)

    private func served(_ id: String, type: String = "POST",
                        consented: (latitude: Double, longitude: Double)? = (48.87, 2.36)) -> NearbyPost {
        UnifiedMapFixtures.served(id, type: type, consented: consented)
    }

    private func frame(_ latitude: Double, _ radiusKm: Double = 3) -> UnifiedMapFrame {
        UnifiedMapFixtures.frame(latitude, radiusKm: radiusKm)
    }

    private func waitUntil(_ condition: @escaping @MainActor () -> Bool) async -> Bool {
        await UnifiedMapFixtures.waitUntil(condition)
    }

    private func makeLoader(
        service: FakeUnifiedDensityService = FakeUnifiedDensityService(),
        store: UnifiedMapPublicationsStore = UnifiedMapPublicationsStore()
    ) -> (sut: UnifiedMapPublicationsLoader, service: FakeUnifiedDensityService) {
        (UnifiedMapPublicationsLoader(service: service, store: store, calm: .milliseconds(20)), service)
    }

    private func makeRig(defaults: UserDefaults? = nil) -> Rig {
        let live = SharedLocationsLive(
            viewerId: { "me" },
            snapshot: { _ in [] },
            changedEvents: Empty().eraseToAnyPublisher(),
            endedEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher(),
            now: { Date(timeIntervalSince1970: 1_800_000_000) }
        )
        let people = SharedLocationsMapViewModel(live: live, people: FakeCirclePeople([]), presence: { _ in nil },
                                                 calm: .milliseconds(20))
        let service = FakeUnifiedDensityService()
        let suite = UserDefaults(suiteName: "unified-map-publications-\(UUID().uuidString)") ?? .standard
        let sut = UnifiedMapViewModel(
            entry: .chats,
            people: people,
            density: UnifiedMapDensityLoader(service: service, store: UnifiedMapDensityStore(), calm: .milliseconds(20)),
            publications: makeLoader(service: service).sut,
            zonePublications: makeLoader(service: service).sut,
            location: UnifiedMapViewModelTests.FakeLocation(status: .denied),
            network: FakeNetworkMonitor(isOnline: true),
            preferences: UnifiedMapDefaultsPreferences(defaults: defaults ?? suite)
        )
        return Rig(sut: sut, service: service)
    }

    /// Une carte dont la densité du cadre (centre 10, 2 ; maille ville) est peinte.
    private func paintedRig(_ cells: [NearbyDensityCell]) async -> Rig {
        let rig = makeRig()
        rig.service.cellsByLatitude[10] = cells
        rig.sut.frameChanged(frame(10, 25))
        _ = await waitUntil { rig.sut.publicationsState == .loaded }
        return rig
    }

    // MARK: - L'épingle

    func test_pin_servedWithConsentedPoint_usesItNotTheBadge() throws {
        let pin = try XCTUnwrap(UnifiedMapPublicationPin(served("p1", type: "REEL", consented: (49, 2))))

        XCTAssertEqual(pin.id, "p1")
        XCTAssertEqual(pin.kind, .reel)
        XCTAssertEqual(pin.point, UnifiedMapPoint(latitude: 49, longitude: 2), "le point consenti, jamais le badge de lieu")
    }

    func test_pin_withoutConsentedPoint_isAbsent() {
        XCTAssertNil(UnifiedMapPublicationPin(served("p1", consented: nil)),
                     "sans point consenti servi, la publication reste en liste : aucune épingle au badge")
    }

    func test_pin_statusPost_isAbsent() {
        XCTAssertNil(UnifiedMapPublicationPin(served("p1", type: "STATUS")))
    }

    func test_pin_unknownType_isAbsent() {
        XCTAssertNil(UnifiedMapPublicationPin(served("p1", type: "POLL")))
    }

    func test_pin_blurredPrecision_carriesTheHaloOfItsGrain() throws {
        let base = served("p1", consented: (48.9, 2.4))
        let city = NearbyPost(post: base.post, distanceMeters: nil, geoPoint: base.geoPoint, geoPrecision: .city)

        let pin = try XCTUnwrap(UnifiedMapPublicationPin(city))

        XCTAssertEqual(pin.haloRadiusMeters, DiscoverabilityPrecision.city.haloRadiusMeters,
                       "un point arrondi à la ville se cerne : sans son cercle il se lit comme une adresse")
    }

    func test_pin_exactOrUnknownPrecision_hasNoHalo() throws {
        let base = served("p1")
        let exact = NearbyPost(post: base.post, distanceMeters: nil, geoPoint: base.geoPoint, geoPrecision: .exact)

        XCTAssertNil(try XCTUnwrap(UnifiedMapPublicationPin(exact)).haloRadiusMeters)
        XCTAssertNil(try XCTUnwrap(UnifiedMapPublicationPin(base)).haloRadiusMeters)
    }

    // MARK: - La ville d'origine (spec « ville des publications » § 1)

    func test_pin_originSource_isACityZone_withItsName() throws {
        let base = served("p1", consented: (48.9, 2.3))
        let origin = NearbyPost(post: base.post, distanceMeters: nil, geoPoint: base.geoPoint, geoPrecision: nil,
                                geoSource: .origin, originCity: "Courbevoie", originCountryCode: "FR")

        let pin = try XCTUnwrap(UnifiedMapPublicationPin(origin))

        XCTAssertTrue(pin.isOrigin)
        XCTAssertEqual(pin.cityLabel, "Courbevoie")
        XCTAssertEqual(pin.haloRadiusMeters, DiscoverabilityPrecision.city.haloRadiusMeters,
                       "une ville d'origine se dessine comme une zone, même quand le grain n'est pas servi")
    }

    func test_pin_placeSource_isAPreciseMarker_withoutCityLabel() throws {
        let base = served("p1")
        let place = NearbyPost(post: base.post, distanceMeters: nil, geoPoint: base.geoPoint, geoPrecision: .exact,
                               geoSource: .place, originCity: "Courbevoie")

        let pin = try XCTUnwrap(UnifiedMapPublicationPin(place))

        XCTAssertFalse(pin.isOrigin)
        XCTAssertNil(pin.cityLabel)
        XCTAssertNil(pin.haloRadiusMeters)
    }

    func test_originZoneLabel_namesTheCity_andCountsAGroup() {
        XCTAssertEqual(UnifiedMapOriginZoneCopy.label(city: "Lyon", count: 1), "Lyon")
        XCTAssertEqual(UnifiedMapOriginZoneCopy.label(city: "Lyon", count: 3), "Lyon · 3")
        XCTAssertEqual(UnifiedMapOriginZoneCopy.label(city: nil, count: 1), UnifiedMapOriginZoneCopy.unnamedCity)
    }

    func test_areStacked_pinsOnTheSameQuantizedPoint_cannotBeSpreadByZooming() {
        let here = UnifiedMapPoint(latitude: 10.01, longitude: 2)
        let there = UnifiedMapPoint(latitude: 10.02, longitude: 2)

        XCTAssertTrue(UnifiedMapPublicationPins.areStacked([here, here, here]))
        XCTAssertFalse(UnifiedMapPublicationPins.areStacked([here, there]))
        XCTAssertFalse(UnifiedMapPublicationPins.areStacked([]))
    }

    func test_shown_kindSwitchedOff_dropsItsPins() {
        let posts = [served("post"), served("reel", type: "REEL"), served("story", type: "STORY")]

        let pins = UnifiedMapPublicationPins.shown(posts, enabled: [.post, .story])

        XCTAssertEqual(pins.map(\.id), ["post", "story"])
    }

    func test_pinsMode_beyondRadiusThreshold_pinsEachZoneWithItsCount() {
        let near = UnifiedMapPublicationPins.maxRadiusKm
        let wide = UnifiedMapPublicationPins.maxRadiusKm * 4

        XCTAssertTrue(UnifiedMapPublicationPins.showsPins(mode: .pins, radiusKm: near))
        XCTAssertFalse(UnifiedMapPublicationPins.showsZonePins(mode: .pins, radiusKm: near))
        XCTAssertFalse(UnifiedMapPublicationPins.showsPins(mode: .pins, radiusKm: wide))
        XCTAssertTrue(UnifiedMapPublicationPins.showsZonePins(mode: .pins, radiusKm: wide),
                      "le mode épingles montre des épingles à toute échelle, une par zone quand la vue est large")
        XCTAssertFalse(UnifiedMapPublicationPins.showsDensity(mode: .pins, radiusKm: wide))
        XCTAssertFalse(UnifiedMapPublicationPins.showsDensity(mode: .pins, radiusKm: near))
        XCTAssertFalse(UnifiedMapPublicationPins.showsZonePins(mode: .density, radiusKm: wide))
    }

    func test_zonePins_carryTheLitCountOfEachZone_densestFirst() {
        let small = UnifiedMapDensityCell(latitude: 1, longitude: 0, counts: [.post: 1, .reel: 1], total: 2)
        let big = UnifiedMapDensityCell(latitude: 2, longitude: 0, counts: [.story: 9], total: 9)
        let countless = UnifiedMapDensityCell(latitude: 3, longitude: 0, counts: nil, total: 1)

        let all = UnifiedMapZonePin.shown([small, countless, big], enabled: Set(PublicationKind.allCases))
        let postsOnly = UnifiedMapZonePin.shown([small, countless, big], enabled: [.post])

        XCTAssertEqual(all.map(\.count), [9, 2, nil])
        XCTAssertEqual(postsOnly.map(\.cell.latitude), [1])
        XCTAssertEqual(postsOnly.first?.count, 1, "le nombre ne compte que les types allumés")
    }

    func test_showsDensity_densityAndListModes_keepTheDensity() {
        XCTAssertTrue(UnifiedMapPublicationPins.showsDensity(mode: .density, radiusKm: 1))
        XCTAssertTrue(UnifiedMapPublicationPins.showsDensity(mode: .list, radiusKm: 1))
        XCTAssertFalse(UnifiedMapPublicationPins.showsPins(mode: .list, radiusKm: 1))
    }

    func test_showsPins_densityMode_zoomedIn_pinsRiseOverTheDensity() {
        let near = UnifiedMapPublicationPins.maxRadiusKm
        let wide = UnifiedMapPublicationPins.maxRadiusKm * 4

        XCTAssertTrue(UnifiedMapPublicationPins.showsPins(mode: .density, radiusKm: near),
                      "zoomer sur la densité révèle les publications qu'elle compte")
        XCTAssertTrue(UnifiedMapPublicationPins.showsDensity(mode: .density, radiusKm: near))
        XCTAssertFalse(UnifiedMapPublicationPins.showsPins(mode: .density, radiusKm: wide))
    }

    func test_loadsPublications_listMode_zoomedIn_loadsThemForTheList() {
        let near = UnifiedMapPublicationPins.maxRadiusKm
        let wide = UnifiedMapPublicationPins.maxRadiusKm * 4

        XCTAssertTrue(UnifiedMapPublicationPins.loadsPublications(mode: .list, radiusKm: near))
        XCTAssertTrue(UnifiedMapPublicationPins.loadsPublications(mode: .list, radiusKm: wide),
                      "la liste suit l'endroit où l'on regarde, à toute échelle (#21600)")
        XCTAssertTrue(UnifiedMapPublicationPins.loadsPublications(mode: .density, radiusKm: near))
        XCTAssertFalse(UnifiedMapPublicationPins.loadsPublications(mode: .pins, radiusKm: wide))
    }

    // MARK: - Le chargeur

    func test_frameChanged_burst_queriesOnceOnLastFrame() async {
        let (sut, service) = makeLoader()
        service.postsByLatitude[30] = [served("p30")]

        sut.frameChanged(frame(10), isOffline: false)
        sut.frameChanged(frame(30), isOffline: false)

        let loaded = await waitUntil { sut.state == .loaded }
        XCTAssertTrue(loaded)
        XCTAssertEqual(service.nearbyRequests.map(\.latitude), [30])
        XCTAssertEqual(sut.posts.map(\.id), ["p30"])
    }

    func test_frameChanged_knownFrame_paintsSessionMemoryWithItsConsentedPoints() async {
        let (sut, service) = makeLoader()
        service.postsByLatitude[10] = [served("p10", consented: (49, 2))]
        sut.frameChanged(frame(10), isOffline: false)
        _ = await waitUntil { sut.state == .loaded }
        sut.frameChanged(frame(20), isOffline: false)
        _ = await waitUntil { service.nearbyRequests.count == 2 && sut.state == .loaded }

        sut.frameChanged(frame(10), isOffline: false)

        XCTAssertEqual(sut.state, .cachedStale)
        XCTAssertEqual(UnifiedMapPublicationPins.shown(sut.posts, enabled: all).map(\.point),
                       [UnifiedMapPoint(latitude: 49, longitude: 2)],
                       "ce qui est gardé pour la session garde le point consenti : l'épingle se repose sans le réseau")
    }

    func test_frameChanged_staleResponse_isNotPublished() async {
        let (sut, service) = makeLoader()
        service.postsByLatitude[10] = [served("p10")]
        service.postsByLatitude[20] = [served("p20")]
        service.heldNearbyLatitudes = [10]
        sut.frameChanged(frame(10), isOffline: false)
        _ = await waitUntil { service.nearbyRequests.count == 1 }

        sut.frameChanged(frame(20), isOffline: false)
        _ = await waitUntil { sut.posts.map(\.id) == ["p20"] }
        service.heldNearbyLatitudes = []
        _ = await waitUntil { service.nearbyAnsweredLatitudes.count == 2 }
        await Task.yield()

        XCTAssertEqual(sut.posts.map(\.id), ["p20"])
    }

    func test_frameChanged_offline_neverQueries() async {
        let (sut, service) = makeLoader()

        sut.frameChanged(frame(10), isOffline: true)
        try? await Task.sleep(nanoseconds: 80_000_000)

        XCTAssertEqual(sut.state, .offline)
        XCTAssertTrue(service.nearbyRequests.isEmpty)
    }

    func test_load_serviceFails_keepsPostsAndSaysError() async {
        let (sut, service) = makeLoader()
        service.postsByLatitude[10] = [served("p10")]
        await sut.load(frame(10), isOffline: false)
        service.nearbyFails = true

        await sut.load(frame(20), isOffline: false)

        XCTAssertEqual(sut.state, .error(UnifiedMapLayer.publications.rawValue))
        XCTAssertEqual(sut.posts.map(\.id), ["p10"])
    }

    func test_holder_anotherAccount_startsFromEmptyPublications() {
        let alice = UnifiedMapDensityStoreHolder.publications(for: "alice")
        alice.keep([served("p1")], for: "cadre")

        let bob = UnifiedMapDensityStoreHolder.publications(for: "bob")

        XCTAssertNil(bob.value(for: "cadre"), "les publications servies à un compte ne se montrent jamais à un autre")
    }

    // MARK: - Toucher la carte

    func test_touchedMap_onTypedCell_opensItsZoneAndFocusesPublications() async {
        let rig = await paintedRig([UnifiedMapFixtures.typed(10, reel: 12)])

        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10.02, longitude: 2.01))

        XCTAssertEqual(rig.sut.zone?.cell.latitude, 10)
        XCTAssertEqual(rig.sut.zone?.cellSize, .city)
        XCTAssertEqual(rig.sut.focus, .publications)
    }

    func test_touchedMap_onCountlessCell_opensItsZoneAndListsIt() async {
        let rig = await paintedRig([NearbyDensityCell(cellLat: 10, cellLng: 2, count: 1)])

        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10, longitude: 2))

        XCTAssertEqual(rig.sut.zone?.cell.latitude, 10, "toucher une zone diffuse liste ses publications (#21598)")
        XCTAssertEqual(rig.sut.focus, .publications)
        let asked = await waitUntil { !rig.service.nearbyRequests.isEmpty }
        XCTAssertTrue(asked)
    }

    func test_touchedMap_outsideEveryCell_keepsFocusAndOpensNothing() async {
        let rig = await paintedRig([UnifiedMapFixtures.typed(10, reel: 12)])

        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 40, longitude: 2))

        XCTAssertNil(rig.sut.zone)
        XCTAssertEqual(rig.sut.focus, .friends)
    }

    func test_touchedMap_kindOfTheCellSwitchedOff_opensNothing() async {
        let rig = await paintedRig([UnifiedMapFixtures.typed(10, reel: 12), UnifiedMapFixtures.typed(11, post: 4)])
        rig.sut.toggle(.reel)

        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10, longitude: 2))

        XCTAssertNil(rig.sut.zone)
    }

    func test_touchedZone_listsOnlyPublicationsInsideTheCell() async {
        let rig = await paintedRig([UnifiedMapFixtures.typed(10, reel: 12)])
        rig.service.postsByLatitude[10] = [
            served("dedans", type: "REEL", consented: (10.02, 2.01)),
            served("dehors", type: "REEL", consented: (10.06, 2.01)),
            served("sans-point", type: "REEL", consented: nil),
        ]

        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10, longitude: 2))

        let listed = await waitUntil { rig.sut.zoneState == .loaded }
        XCTAssertTrue(listed)
        XCTAssertEqual(rig.sut.zonePublications.map(\.id), ["dedans"],
                       "la liste d'une zone ne déborde pas de sa cellule")
    }

    func test_touchedZone_kindSwitchedOff_leavesItOutOfTheList() async {
        let rig = await paintedRig([UnifiedMapFixtures.typed(10, post: 5, reel: 12)])
        rig.service.postsByLatitude[10] = [
            served("reel", type: "REEL", consented: (10.01, 2.01)),
            served("post", consented: (10.01, 2.01)),
        ]
        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10, longitude: 2))
        _ = await waitUntil { rig.sut.zoneState == .loaded }

        rig.sut.toggle(.reel)

        XCTAssertEqual(rig.sut.zonePublications.map(\.id), ["post"])
    }

    func test_openZone_fromAnotherZone_saysLoadingNotTheStateOfThePreviousZone() async {
        let rig = await paintedRig([UnifiedMapFixtures.typed(10, reel: 12), UnifiedMapFixtures.typed(11, post: 9)])
        rig.service.postsByLatitude[10] = [served("dedans", type: "REEL", consented: (10.02, 2.01))]
        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10, longitude: 2))
        _ = await waitUntil { rig.sut.zoneState == .loaded }
        rig.service.heldNearbyLatitudes = [11]

        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 11, longitude: 2))

        let loading = await waitUntil { rig.sut.zoneState == .loading }
        XCTAssertTrue(loading, "une zone neuve attend sa liste : elle ne se dit pas vide sur la foi de la précédente")
        XCTAssertTrue(rig.sut.zonePublications.isEmpty)
        rig.service.heldNearbyLatitudes = []
    }

    func test_touchedCluster_stackedPins_opensTheZoneThatListsThem() async {
        let rig = makeRig()
        rig.service.postsByLatitude[10] = [served("a", type: "REEL", consented: (10.01, 2)),
                                           served("b", type: "REEL", consented: (10.01, 2)),
                                           served("c", consented: (10.01, 2))]
        rig.sut.frameChanged(frame(10, 3))
        rig.sut.cyclePublicationMode()
        _ = await waitUntil { rig.sut.publicationPins.count == 3 }
        rig.service.postsByLatitude[10.01] = rig.service.postsByLatitude[10] ?? []

        rig.sut.touchedCluster(ids: ["a", "b", "c"])

        let listed = await waitUntil { rig.sut.zoneState == .loaded }
        XCTAssertTrue(listed)
        XCTAssertEqual(rig.sut.focus, .publications)
        XCTAssertEqual(rig.sut.zone?.cellSize, .neighborhood)
        XCTAssertEqual(rig.sut.zone.map { UnifiedMapZoneSheetModel.headline($0.cell, enabled: all) }, .mostly(.reel))
        XCTAssertEqual(Set(rig.sut.zonePublications.map(\.id)), ["a", "b", "c"],
                       "des épingles empilées sur un même point arrondi restent ouvrables : zoomer ne les sépare jamais")
    }

    func test_touchedCluster_unknownPins_opensNothing() async {
        let rig = makeRig()

        rig.sut.touchedCluster(ids: ["absent"])

        XCTAssertNil(rig.sut.zone)
        XCTAssertEqual(rig.sut.focus, .friends)
    }

    func test_closedZone_clearsTheZoneAndItsList() async {
        let rig = await paintedRig([UnifiedMapFixtures.typed(10, reel: 12)])
        rig.service.postsByLatitude[10] = [served("dedans", type: "REEL", consented: (10.02, 2.01))]
        rig.sut.touchedMap(at: UnifiedMapPoint(latitude: 10, longitude: 2))
        _ = await waitUntil { rig.sut.zoneState == .loaded }

        rig.sut.closedZone()

        XCTAssertNil(rig.sut.zone)
        XCTAssertTrue(rig.sut.zonePublications.isEmpty)
    }

    // MARK: - Les lignes de publication d'une zone

    func test_publicationRows_distanceIsFromMeToTheConsentedPoint() throws {
        let me = UnifiedMapPoint(latitude: 48.87, longitude: 2.36)
        let posts = [served("reel", type: "REEL", consented: (48.88, 2.36)), served("sans-point", consented: nil)]

        let rows = UnifiedMapZonePublication.rows(posts, me: me, preferredLanguages: ["fr"])

        XCTAssertEqual(rows.map(\.id), ["reel"])
        XCTAssertEqual(rows.first?.kind, .reel)
        let meters = try XCTUnwrap(rows.first?.distanceMeters)
        XCTAssertEqual(meters, 1_112, accuracy: 30, "la distance à moi, pas celle que la passerelle mesure du centre demandé")
    }

    func test_publicationRows_withoutMyPosition_sayNoDistance() {
        let rows = UnifiedMapZonePublication.rows([served("p1")], me: nil, preferredLanguages: ["fr"])

        XCTAssertEqual(rows.count, 1)
        XCTAssertNil(rows.first?.distanceMeters)
    }

    // MARK: - Les épingles du cadre

    func test_frameChanged_densityMode_wideFrame_neverFetchesPublications() async {
        let rig = makeRig()

        rig.sut.frameChanged(frame(10, 200))
        _ = await waitUntil { rig.sut.publicationsState == .loaded }

        XCTAssertTrue(rig.service.nearbyRequests.isEmpty, "une densité vue de loin ne demande aucune publication")
        XCTAssertTrue(rig.sut.publicationPins.isEmpty)
    }

    func test_frameChanged_densityMode_zoomedIn_pinsThePublicationsOfTheFrame() async {
        let rig = makeRig()
        rig.service.postsByLatitude[10] = [served("p1", type: "REEL", consented: (10.01, 2))]

        rig.sut.frameChanged(frame(10, 3))

        let pinned = await waitUntil { rig.sut.publicationPins.map(\.id) == ["p1"] }
        XCTAssertTrue(pinned, "le mode par défaut montre les épingles dès qu'on est assez près")
        XCTAssertTrue(rig.sut.showsDensity)
    }

    func test_listPublications_listMode_listsThePublicationsOfTheFrame_nearestFirst() async {
        let rig = makeRig()
        rig.service.postsByLatitude[10] = [served("far", consented: (10.03, 2)), served("near", consented: (10.001, 2))]
        rig.sut.frameChanged(frame(10, 3))
        rig.sut.cyclePublicationMode()
        rig.sut.cyclePublicationMode()

        let listed = await waitUntil { rig.sut.listPublications.count == 2 }
        XCTAssertTrue(listed)
        XCTAssertEqual(rig.sut.listPublications.map(\.post.id), ["near", "far"])
        XCTAssertEqual(rig.sut.publicationMode, .list)
        XCTAssertTrue(rig.sut.publicationPins.isEmpty, "en liste, les publications se lisent, elles ne s'épinglent pas")
    }

    func test_cyclePublicationMode_toPins_fetchesAndPinsThePublicationsOfTheFrame() async {
        let rig = makeRig()
        rig.service.postsByLatitude[10] = [served("p1", type: "STORY", consented: (10.01, 2))]
        rig.sut.frameChanged(frame(10, 3))

        rig.sut.cyclePublicationMode()

        let pinned = await waitUntil { rig.sut.publicationPins.map(\.id) == ["p1"] }
        XCTAssertTrue(pinned)
        XCTAssertTrue(rig.sut.showsPins)
        XCTAssertFalse(rig.sut.showsDensity)
    }

    func test_publicationPins_wideFrame_yieldToZonePins() async {
        let rig = makeRig()
        rig.service.postsByLatitude[10] = [served("p1", consented: (10.01, 2))]
        rig.sut.frameChanged(frame(10, 200))

        rig.sut.cyclePublicationMode()
        try? await Task.sleep(nanoseconds: 80_000_000)

        XCTAssertFalse(rig.sut.showsPins)
        XCTAssertFalse(rig.sut.showsDensity, "le mode épingles ne retombe pas sur la nappe")
        XCTAssertTrue(rig.sut.publicationPins.isEmpty)
        XCTAssertTrue(rig.service.nearbyRequests.isEmpty, "aucune page demandée pour des épingles qu'on ne montre pas")
    }

    func test_listMode_wideFrame_listsThePublicationsOfTheFrame() async {
        let rig = makeRig()
        rig.service.postsByLatitude[10] = [served("far", consented: (10.5, 2)), served("near", consented: (10.01, 2))]
        rig.sut.frameChanged(frame(10, 200))
        rig.sut.cyclePublicationMode()
        rig.sut.cyclePublicationMode()

        let listed = await waitUntil { rig.sut.listPublications.count == 2 }
        XCTAssertTrue(listed, "la liste se remplit de l'endroit regardé, même de loin (#21600)")
        XCTAssertEqual(rig.sut.listPublications.map(\.post.id), ["near", "far"])
    }

    func test_publicationPins_kindSwitchedOff_dropsItsPins() async {
        let rig = makeRig()
        rig.service.postsByLatitude[10] = [served("post", consented: (10.01, 2)),
                                           served("reel", type: "REEL", consented: (10.01, 2))]
        rig.sut.frameChanged(frame(10, 3))
        rig.sut.cyclePublicationMode()
        _ = await waitUntil { rig.sut.publicationPins.count == 2 }

        rig.sut.toggle(.reel)

        XCTAssertEqual(rig.sut.publicationPins.map(\.id), ["post"])
    }
}
