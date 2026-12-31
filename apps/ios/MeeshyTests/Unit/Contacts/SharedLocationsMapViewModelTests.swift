import Combine
import MapKit
import XCTest
import MeeshySDK
@testable import Meeshy

/// La carte des positions qu'on me partage sur iOS (#16983, iso web #16984) : chaque épingle est la position SERVIE et
/// rien de plus fin ; une montée de précision affine l'épingle sans recharger, une fin l'efface ; la personne est nommée
/// par l'annuaire des cercles et « Quelqu'un » sinon ; une présence hors ligne ne dessine aucun anneau ; un glisser ne
/// rattrape qu'une fois, sur la dernière emprise.
@MainActor
final class SharedLocationsMapViewModelTests: XCTestCase {

    final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    final class SnapshotSpy: @unchecked Sendable {
        var requested: [SharedLocationBounds?] = []
        var served: [SharedLocationChanged] = []
    }

    final class PresenceBoard: @unchecked Sendable {
        var states: [String: PresenceState] = ["alice": .online]
    }

    private struct Rig {
        let sut: SharedLocationsMapViewModel
        let live: SharedLocationsLive
        let changed: PassthroughSubject<SharedLocationChanged, Never>
        let ended: PassthroughSubject<SharedLocationEnded, Never>
        let spy: SnapshotSpy
    }

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func makeRig(
        people: [CirclePerson] = [],
        presence: [String: PresenceState] = [:]
    ) -> Rig {
        let clock = Clock()
        let spy = SnapshotSpy()
        let changed = PassthroughSubject<SharedLocationChanged, Never>()
        let ended = PassthroughSubject<SharedLocationEnded, Never>()
        let live = SharedLocationsLive(
            viewerId: { "me" },
            snapshot: { bounds in
                spy.requested.append(bounds)
                return spy.served
            },
            changedEvents: changed.eraseToAnyPublisher(),
            endedEvents: ended.eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher(),
            now: { clock.now }
        )
        let sut = SharedLocationsMapViewModel(
            live: live,
            people: FakeCirclePeople(people),
            presence: { presence[$0] },
            calm: .milliseconds(20)
        )
        return Rig(sut: sut, live: live, changed: changed, ended: ended, spy: spy)
    }

    private func served(
        _ userId: String = "alice",
        latitude: Double = 48.85,
        longitude: Double = 2.35,
        precision: SharedLocationPrecision = .city,
        radius: Double = 8000,
        circle: RelationLevel? = nil,
        at offset: TimeInterval = 0
    ) -> SharedLocationChanged {
        SharedLocationChanged(
            userId: userId, latitude: latitude, longitude: longitude, precision: precision, radiusMeters: radius,
            updatedAt: t0.addingTimeInterval(offset), expiresAt: t0.addingTimeInterval(offset + 3600), circle: circle
        )
    }

    private func waitForPins(_ sut: SharedLocationsMapViewModel, _ predicate: @escaping ([SharedLocationPin]) -> Bool) async {
        let reached = expectation(description: "épingles attendues")
        let watch = sut.$pins.first(where: predicate).sink { _ in reached.fulfill() }
        await fulfillment(of: [reached], timeout: 2)
        watch.cancel()
    }

    // MARK: - Ce qui est servi, et rien de plus

    func test_pins_carryTheServedPositionAndRadius_neverFiner() {
        let rig = makeRig()

        rig.live.receive(served(latitude: 48.85, longitude: 2.35, precision: .city, radius: 8000))

        let pin = rig.sut.pins.first
        XCTAssertEqual(rig.sut.pins.count, 1)
        XCTAssertEqual(pin?.latitude, 48.85)
        XCTAssertEqual(pin?.longitude, 2.35)
        XCTAssertEqual(pin?.radiusMeters, 8000)
        XCTAssertEqual(pin?.precision, .city)
    }

    func test_aRaisedPrecision_refinesThePinWithoutReloading() {
        let rig = makeRig()
        rig.live.receive(served(latitude: 48.85, precision: .city, radius: 8000))

        rig.live.receive(served(latitude: 48.8566, precision: .exact, radius: 25, at: 10))

        XCTAssertEqual(rig.sut.pins.first?.latitude, 48.8566)
        XCTAssertEqual(rig.sut.pins.first?.precision, .exact)
        XCTAssertEqual(rig.sut.pins.first?.radiusMeters, 25)
        XCTAssertTrue(rig.spy.requested.isEmpty, "la montée arrive par l'événement, sans rattrapage")
    }

    func test_anEndedShare_removesThePin() {
        let rig = makeRig()
        rig.live.receive(served("alice"))
        rig.live.receive(served("bob"))

        rig.live.clear("alice")

        XCTAssertEqual(rig.sut.pins.map(\.id), ["bob"])
    }

    // MARK: - Le cercle (#17013)

    func test_threeCircles_threeMarkers_distinctToTheEyeAndToVoiceOver() {
        let rig = makeRig()

        rig.live.receive(served("a", circle: .friend))
        rig.live.receive(served("b", circle: .close))
        rig.live.receive(served("c", circle: .blood))

        let byId = Dictionary(uniqueKeysWithValues: rig.sut.pins.map { ($0.id, $0) })
        XCTAssertEqual(byId["a"]?.circleIcon, "🤝")
        XCTAssertEqual(byId["b"]?.circleIcon, "🔥")
        XCTAssertEqual(byId["c"]?.circleIcon, "🩸")
        XCTAssertEqual(Set(rig.sut.pins.map(\.accessibilityLabel)).count, 3)
        XCTAssertTrue(byId["b"]?.accessibilityLabel.contains(CircleLevelNames.title(of: .close)) == true)
    }

    func test_noServedCircle_keepsANeutralMarker_neverAGuess() {
        let rig = makeRig()

        rig.live.receive(served("alice"))

        XCTAssertNil(rig.sut.pins.first?.circle)
        XCTAssertNil(rig.sut.pins.first?.circleIcon)
        XCTAssertFalse(rig.sut.pins.first?.accessibilityLabel.contains(CircleLevelNames.title(of: .friend)) ?? true)
    }

    func test_aRaisedCircle_changesTheMarkerWithoutANewPosition() {
        let rig = makeRig()
        rig.live.receive(served(circle: .friend))

        rig.live.receive(served(circle: .blood))

        XCTAssertEqual(rig.sut.pins.first?.circle, .blood)
        XCTAssertTrue(rig.spy.requested.isEmpty)
    }

    // MARK: - Qui, et sa présence

    func test_aKnownPerson_isNamedAndInitialled() async {
        let rig = makeRig(people: [CirclePerson(id: "alice", name: "Alice Martin", username: "alice", avatarURL: nil)])

        rig.live.receive(served("alice"))
        await waitForPins(rig.sut) { $0.first?.name == "Alice Martin" }

        XCTAssertEqual(rig.sut.pins.first?.initials, "AM")
        XCTAssertTrue(rig.sut.pins.first?.accessibilityLabel.hasPrefix("Alice Martin, ") == true)
    }

    func test_anUnknownPerson_isSomeone_neverAnIdentifier() {
        let rig = makeRig()

        rig.live.receive(served("665f1c2e9b1d4a0012345678"))

        XCTAssertFalse(rig.sut.pins.first?.name.contains("665f1c2e") ?? true)
        XCTAssertFalse(rig.sut.pins.first?.name.isEmpty ?? true)
    }

    func test_presence_offlineDrawsNoRing_onlineDoes() {
        let rig = makeRig(presence: ["alice": .offline, "bob": .online])

        rig.live.receive(served("alice"))
        rig.live.receive(served("bob"))

        let byId = Dictionary(uniqueKeysWithValues: rig.sut.pins.map { ($0.id, $0) })
        XCTAssertNil(byId["alice"]?.presence)
        XCTAssertEqual(byId["bob"]?.presence, .online)
    }

    /// Une épingle posée garde sa position des heures : sa pastille suit le battement de présence, sans attendre
    /// qu'une position bouge (#11412).
    func test_aPresenceBeat_repaintsThePinnedRing_withoutAPositionChange() {
        let board = PresenceBoard()
        let beat = PassthroughSubject<Void, Never>()
        let live = SharedLocationsLive(
            viewerId: { "me" },
            snapshot: { _ in [] },
            changedEvents: Empty().eraseToAnyPublisher(),
            endedEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher(),
            now: { Date(timeIntervalSince1970: 1_800_000_000) }
        )
        let sut = SharedLocationsMapViewModel(
            live: live,
            people: FakeCirclePeople([]),
            presence: { board.states[$0] },
            presenceRefresh: beat.eraseToAnyPublisher()
        )
        live.receive(served("alice"))
        XCTAssertEqual(sut.pins.first?.presence, .online)

        board.states["alice"] = .away
        beat.send(())

        XCTAssertEqual(sut.pins.first?.presence, .away)
    }

    // MARK: - Rattrapage

    func test_appeared_catchesUpTheWholeWorld_andForgetsAnEndMissedWhileClosed() async {
        let rig = makeRig()
        rig.live.receive(served("alice"))
        rig.spy.served = []

        await rig.sut.appeared()

        XCTAssertEqual(rig.spy.requested, [nil])
        XCTAssertTrue(rig.sut.pins.isEmpty)
    }

    func test_regionChanged_catchesUpOnce_onTheLastBounds() async {
        let rig = makeRig()
        let first = SharedLocationBounds(minLongitude: 0, minLatitude: 0, maxLongitude: 10, maxLatitude: 10)
        let last = SharedLocationBounds(minLongitude: 2, minLatitude: 48, maxLongitude: 3, maxLatitude: 49)
        let caughtUp = expectation(description: "un rattrapage")
        rig.spy.served = [served("alice")]

        rig.sut.regionChanged(first)
        rig.sut.regionChanged(last)
        let watch = rig.sut.$pins.first { !$0.isEmpty }.sink { _ in caughtUp.fulfill() }
        await fulfillment(of: [caughtUp], timeout: 2)
        watch.cancel()

        XCTAssertEqual(rig.spy.requested, [last])
    }

    // MARK: - Le cercle servi et « Pas sur la carte » (#18872)

    func test_theServedCircle_andTheDirectoryAvatar_reachThePin() async {
        let rig = makeRig(people: [CirclePerson(id: "alice", name: "Alice Martin", username: nil, avatarURL: "https://cdn/a.jpg")])

        rig.live.receive(SharedLocationChanged(
            userId: "alice", latitude: 38.71, longitude: -9.13, precision: .neighborhood, radiusMeters: 1200,
            updatedAt: t0, expiresAt: t0.addingTimeInterval(3600), circle: .close
        ))
        await waitForPins(rig.sut) { $0.first?.avatarURL != nil }

        XCTAssertEqual(rig.sut.pins.first?.circle, .close)
        XCTAssertEqual(rig.sut.pins.first?.avatarURL, "https://cdn/a.jpg")
        XCTAssertEqual(rig.sut.pins.first?.updatedAt, t0)
    }

    /// L'avatar complet de la carte (#21406) : le décor servi par l'annuaire voyage avec l'épingle, jamais fabriqué.
    func test_theDirectoryDecor_reachesThePin() async {
        let ring = ServedProfileDecorItem(pack: "pack", item: "aurore", origin: .builtin)
        let rig = makeRig(people: [CirclePerson(id: "alice", name: "Alice Martin", username: nil, avatarURL: nil, ring: ring)])

        rig.live.receive(SharedLocationChanged(
            userId: "alice", latitude: 38.71, longitude: -9.13, precision: .neighborhood, radiusMeters: 1200,
            updatedAt: t0, expiresAt: t0.addingTimeInterval(3600), circle: .close
        ))
        await waitForPins(rig.sut) { $0.first?.ring != nil }

        XCTAssertEqual(rig.sut.pins.first?.ring, ring)
    }

    func test_aStoppedShare_goesNotOnTheMap_namedByTheDirectory_withoutAnyPosition() async {
        let rig = makeRig()
        let start = t0
        let log = SharedLocationEndingsLog(live: rig.live, now: { start })
        let sut = SharedLocationsMapViewModel(
            live: rig.live,
            people: FakeCirclePeople([CirclePerson(id: "yuki", name: "Yuki Tanaka", username: nil, avatarURL: nil)]),
            presence: { _ in nil },
            endings: log.$endings.eraseToAnyPublisher(),
            calm: .milliseconds(20)
        )
        rig.live.receive(served("yuki"))
        let named = expectation(description: "Yuki est « pas sur la carte »")
        let watch = sut.$ended.first { $0.first?.name == "Yuki Tanaka" }.sink { _ in named.fulfill() }

        rig.ended.send(SharedLocationEnded(userId: "yuki"))
        await fulfillment(of: [named], timeout: 2)
        watch.cancel()

        XCTAssertEqual(sut.ended.map(\.id), ["yuki"])
        XCTAssertEqual(sut.ended.first?.endedAt, start)
        XCTAssertTrue(sut.pins.isEmpty)
    }

    // MARK: - En pause par fantôme (#19562)

    func test_aServedGhost_isNamedByTheDirectory_withItsCircle_andHasNoPin() async {
        let live = SharedLocationsLive(
            viewerId: { "me" },
            served: { _ in SharedLocationSnapshot(items: [], ghosts: [SharedLocationGhost(userId: "kwame", circle: .blood)]) },
            changedEvents: Empty().eraseToAnyPublisher(),
            endedEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher()
        )
        let sut = SharedLocationsMapViewModel(
            live: live,
            people: FakeCirclePeople([CirclePerson(id: "kwame", name: "Kwame Mensah", username: nil, avatarURL: nil)]),
            presence: { _ in .online }
        )
        live.receive(served("kwame"))
        let named = expectation(description: "Kwame est en fantôme")
        let watch = sut.$ghosts.first { $0.first?.name == "Kwame Mensah" }.sink { _ in named.fulfill() }

        await sut.appeared()
        await fulfillment(of: [named], timeout: 2)
        watch.cancel()

        XCTAssertEqual(sut.ghosts, [SharedLocationGhostPin(id: "kwame", name: "Kwame Mensah", circle: .blood)])
        XCTAssertEqual(sut.ghost(for: "kwame")?.circle, .blood)
        XCTAssertNil(sut.pin(for: "kwame"))
    }

    func test_aGatewayThatServesNoGhost_showsNobodyInGhost() async {
        let rig = makeRig()
        rig.spy.served = [served("alice")]

        await rig.sut.appeared()

        XCTAssertTrue(rig.sut.ghosts.isEmpty)
        XCTAssertEqual(rig.sut.pins.map(\.id), ["alice"])
    }

    // MARK: - « Dernière position connue » hors ligne (K36 `stale`)

    func test_pinFreshness_offlineIsTheLastKnownPosition_neverLive() {
        let pin = SharedLocationPin(id: "a", latitude: 0, longitude: 0, radiusMeters: 10, precision: .exact, name: "A",
                                    initials: "A", presence: nil, deadline: t0.addingTimeInterval(3600), updatedAt: t0)

        XCTAssertEqual(LocationMapPinsLayer.freshness(of: pin, isOffline: true, now: t0), .lastKnown)
        XCTAssertEqual(LocationMapPinsLayer.freshness(of: pin, isOffline: false, now: t0), .live)
        XCTAssertEqual(LocationMapPinsLayer.freshness(of: pin, isOffline: false, now: t0.addingTimeInterval(600)), .settled)
    }

    func test_lastKnownStamp_offline_datesThePin() {
        let pin = SharedLocationPin(id: "a", latitude: 0, longitude: 0, radiusMeters: 10, precision: .exact, name: "A",
                                    initials: "A", presence: nil, deadline: t0.addingTimeInterval(3600), updatedAt: t0)
        let now = t0.addingTimeInterval(420)

        XCTAssertEqual(LocationMapPinsLayer.lastKnownStamp(of: pin, isOffline: true, now: now),
                       ProfileWhereStamp.minutesAgo(7).text(now: now))
    }

    func test_lastKnownStamp_online_saysNothing() {
        let pin = SharedLocationPin(id: "a", latitude: 0, longitude: 0, radiusMeters: 10, precision: .exact, name: "A",
                                    initials: "A", presence: nil, deadline: t0.addingTimeInterval(3600), updatedAt: t0)

        XCTAssertNil(LocationMapPinsLayer.lastKnownStamp(of: pin, isOffline: false, now: t0.addingTimeInterval(420)))
    }

    func test_spokenPin_lastKnown_saysTheAgeOfThePosition() {
        XCTAssertEqual(LocationMapPinsLayer.spoken("Alice", freshness: .lastKnown, stamp: "il y a 7 min"),
                       "Alice, \(LocationMapCopy.lastKnownPosition) · il y a 7 min")
        XCTAssertEqual(LocationMapPinsLayer.spoken("Alice", freshness: .lastKnown, stamp: nil),
                       "Alice, \(LocationMapCopy.lastKnownPosition)")
        XCTAssertEqual(LocationMapPinsLayer.spoken("Alice", freshness: .live, stamp: nil), "Alice")
    }

    // MARK: - L'emprise d'une région : la section lit celle de la base (#24905)

    func test_regionBounds_matchTheVisibleRegion() {
        let viewport = LocationMapViewport(centerLatitude: 48.5, centerLongitude: 2.5, latitudeDelta: 1,
                                           longitudeDelta: 1, width: 390, height: 240)

        XCTAssertEqual(
            viewport.bounds,
            SharedLocationBounds(minLongitude: 2, minLatitude: 48, maxLongitude: 3, maxLatitude: 49)
        )
    }

    func test_regionBounds_acrossTheAntimeridian_fallBackToTheWorld() {
        let viewport = LocationMapViewport(centerLatitude: 0, centerLongitude: 179.5, latitudeDelta: 1,
                                           longitudeDelta: 2, width: 390, height: 240)

        XCTAssertNil(viewport.bounds)
    }

    func test_section_drawsOnTheBase_withTheSharedLayers() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let code = AppSourceGuard.stripComments(try String(
            contentsOf: root.appendingPathComponent("Meeshy/Features/Contacts/SharedLocationsMapSection.swift"), encoding: .utf8))
        XCTAssertTrue(code.contains("LocationMapCanvas("), "la section dessine sur la base commune")
        XCTAssertTrue(code.contains("LocationMapPinsLayer("), "avec les épingles et les disques de flou communs")
        XCTAssertFalse(code.contains("MKCircle"), "plus aucun cercle MapKit à part")
    }
}

/// La position d'un Sang, côté écran (#18872, planche Carte-Sang) : mon fantôme s'applique aussitôt et revient si la
/// passerelle le refuse ; l'historique lu se peint à la réouverture, jamais pour un autre compte.
@MainActor
final class BloodLocationModelTests: XCTestCase {

    final class FakeBloodLocation: BloodLocationProviding, @unchecked Sendable {
        var accepts = true
        var points: [BloodLocationPoint] = []
        var fails = false
        var changes: [BloodLocationSettingsChange] = []

        func history(of userId: String, since: Date?, limit: Int?) async throws -> BloodLocationHistory {
            if fails { throw URLError(.notConnectedToInternet) }
            return BloodLocationHistory(points: points)
        }

        var journal = BloodLocationConsultations(items: [])

        func consultations() async throws -> BloodLocationConsultations { journal }

        func update(_ change: BloodLocationSettingsChange) async throws -> Bool {
            changes.append(change)
            return accepts
        }

        func eraseHistory() async throws {}

        var recorded: [BloodLocationReading] = []
        var keeps = true

        func record(_ reading: BloodLocationReading) async throws -> Bool {
            recorded.append(reading)
            return keeps
        }
    }

    final class GhostMemory: BloodGhostStoring {
        var isGhost = false
        nonisolated deinit {}
    }

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func makeSUT(_ service: FakeBloodLocation, account: String = "me", online: Bool = true,
                         people: [CirclePerson] = [], relations: MockBringService = MockBringService()) -> BloodLocationModel {
        let now = self.now
        return BloodLocationModel(userId: "mina", service: service, ghostStore: GhostMemory(), isOnline: { online },
                                  now: { now }, account: account, people: FakeCirclePeople(people), relations: relations)
    }

    // MARK: - Ne plus recevoir sa position continue (#19479, serveur #19454)

    private func servedRelations(muted: Bool?) -> MockBringService {
        let relations = MockBringService()
        relations.settingsResult = .success(RelationPersonSettings(userId: "mina", bringBlocked: false, bloodLocationMuted: muted))
        return relations
    }

    func test_stopReceiving_isOfferedOnlyWhenTheGatewayServesIt() async {
        let served = makeSUT(FakeBloodLocation(), account: "mute-served", relations: servedRelations(muted: false))
        let oldGateway = makeSUT(FakeBloodLocation(), account: "mute-old", relations: servedRelations(muted: nil))
        let alreadyMuted = makeSUT(FakeBloodLocation(), account: "mute-done", relations: servedRelations(muted: true))
        let unreadable = makeSUT(FakeBloodLocation(), account: "mute-failed")

        await served.load()
        await oldGateway.load()
        await alreadyMuted.load()
        await unreadable.load()

        XCTAssertTrue(served.canStopReceiving)
        XCTAssertFalse(oldGateway.canStopReceiving)
        XCTAssertFalse(alreadyMuted.canStopReceiving)
        XCTAssertFalse(unreadable.canStopReceiving)
    }

    func test_stopReceiving_writesOnlyTheReceptionOfThisBlood_andWithdrawsTheExit() async {
        let relations = servedRelations(muted: false)
        relations.setBlockedResult = .success(RelationPersonSettings(userId: "mina", bringBlocked: false, bloodLocationMuted: true))
        let sut = makeSUT(FakeBloodLocation(), account: "mute-ok", relations: relations)
        await sut.load()

        let stopped = await sut.stopReceiving()

        XCTAssertTrue(stopped)
        XCTAssertEqual(relations.blockedSettings, [.bloodLocation])
        XCTAssertEqual(relations.blockedWrites, [true])
        XCTAssertFalse(sut.canStopReceiving)
        XCTAssertFalse(sut.isStoppingReception)
        XCTAssertNil(sut.notice)
    }

    func test_stopReceiving_refused_keepsTheExit_andSaysSo() async {
        let relations = servedRelations(muted: false)
        let sut = makeSUT(FakeBloodLocation(), account: "mute-refused", relations: relations)
        await sut.load()

        let stopped = await sut.stopReceiving()

        XCTAssertFalse(stopped)
        XCTAssertTrue(sut.canStopReceiving)
        XCTAssertFalse(sut.isStoppingReception)
        XCTAssertEqual(sut.notice, BloodLocationCopy.stopReceivingFailed)
    }

    func test_stopReceiving_notOffered_writesNothing() async {
        let relations = servedRelations(muted: nil)
        let sut = makeSUT(FakeBloodLocation(), account: "mute-none", relations: relations)
        await sut.load()

        let stopped = await sut.stopReceiving()

        XCTAssertFalse(stopped)
        XCTAssertTrue(relations.blockedWrites.isEmpty)
    }

    // MARK: - Sa batterie (planche Carte-Sang)

    func test_batteryLine_saysTheLevelAndTheAgeOfTheReading() {
        let measured = now.addingTimeInterval(-12 * 60)
        let state = BatteryReaderState(userId: "mina", phase: .low, level: 71, charging: false, lowPower: false, measuredAt: measured)

        let line = BloodBatteryLine.resolve(state, now: now)

        XCTAssertEqual(line.title, BloodLocationCopy.battery(level: 71))
        XCTAssertEqual(line.subtitle, RelativeTimeFormatter.longString(for: measured, now: now))
        XCTAssertEqual(line.systemImage, BatteryAnnouncementWording.iconName(for: state))
    }

    func test_batteryLine_withoutAFreshReading_saysNoneAndShowsNoLevel() {
        let stale = BatteryReaderState(userId: "mina", phase: .low, level: 71, charging: false, lowPower: false,
                                       measuredAt: now.addingTimeInterval(-BatteryContract.stateTtl - 60))

        let none = BloodBatteryLine.resolve(nil, now: now)
        let expired = BloodBatteryLine.resolve(stale, now: now)

        XCTAssertEqual(none.title, BloodLocationCopy.batteryUnknown)
        XCTAssertEqual(none.subtitle, BloodLocationCopy.batteryNoReading)
        XCTAssertEqual(expired, none)
    }

    func test_whoLookedAtMyPosition_isNamedByTheCircleDirectory() async {
        let service = FakeBloodLocation()
        service.journal = BloodLocationConsultations(items: [
            BloodLocationConsultation(observerId: "leo", consultedAt: now.addingTimeInterval(-60)),
            BloodLocationConsultation(observerId: "ghost-id", consultedAt: now.addingTimeInterval(-120)),
        ])
        let leo = CirclePerson(id: "leo", name: "Léo Marchetti", username: "leo.m", avatarURL: nil)
        let sut = makeSUT(service, account: "cache-observers", people: [leo])

        await sut.load()

        XCTAssertEqual(sut.consultations?.byObserver.map(\.observerId), ["leo", "ghost-id"])
        XCTAssertEqual(sut.observers["leo"]?.name, "Léo Marchetti")
        XCTAssertNil(sut.observers["ghost-id"])
    }

    func test_ghost_appliesAtOnce_andComesBackWhenRefused() async {
        let service = FakeBloodLocation()
        service.accepts = false
        let sut = makeSUT(service)

        await sut.setGhost(true)

        XCTAssertFalse(sut.isGhost)
        XCTAssertEqual(service.changes.first?.ghost, true)
        XCTAssertNil(service.changes.first?.userId)
    }

    func test_ghost_staysWhenAccepted() async {
        let sut = makeSUT(FakeBloodLocation())

        await sut.setGhost(true)

        XCTAssertTrue(sut.isGhost)
    }

    func test_theReadHistory_paintsAtReopening_onlyForTheSameAccount() async {
        let service = FakeBloodLocation()
        service.points = [BloodLocationPoint(latitude: 38.71, longitude: -9.13, recordedAt: now.addingTimeInterval(-600))]
        await makeSUT(service, account: "cache-a").load()

        service.fails = true
        let reopened = makeSUT(service, account: "cache-a")
        let otherAccount = makeSUT(service, account: "cache-b")

        XCTAssertEqual(reopened.state, .loaded)
        XCTAssertEqual(reopened.points.count, 1)
        XCTAssertTrue(otherAccount.points.isEmpty)
    }

    func test_aFailedFirstLoad_saysOfflineWhenTheNetworkIsGone() async {
        let service = FakeBloodLocation()
        service.fails = true
        let sut = makeSUT(service, account: "cache-offline", online: false)

        await sut.load()

        XCTAssertEqual(sut.state, .failed(offline: true))
    }
}

/// LE RELEVÉ DU SANG (#18872) : au retour au premier plan, un point part si un Sang peut le relire, hors fantôme, avec
/// une permission déjà donnée ; le même lieu ne repart pas avant un quart d'heure ; un refus ne repose pas la question
/// à chaque retour.
@MainActor
final class BloodLocationRecorderTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    final class FixedFix: BloodLocationFixReading {
        var fix: SharedLocationFix?
        var asked = 0
        init(_ fix: SharedLocationFix?) { self.fix = fix }
        nonisolated deinit {}
        func authorizedFix() async -> SharedLocationFix? {
            asked += 1
            return fix
        }
    }

    final class Clock {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        nonisolated deinit {}
    }

    private func makeSUT(service: BloodLocationModelTests.FakeBloodLocation, fix: FixedFix, clock: Clock,
                         enabled: Bool = true, levels: [RelationLevel] = [.blood], ghost: Bool = false,
                         account: String? = "me") -> BloodLocationRecorder {
        let links = levels.enumerated().map { RelationLink(userId: "u\($0.offset)", effectiveLevel: $0.element, grantedByMe: $0.element) }
        let context = BloodLocationRecorderContext(isEnabled: { enabled }, links: { links })
        return BloodLocationRecorder(service: service, fixes: fix, context: context, isGhost: { _ in ghost },
                                     account: { account }, now: { clock.now })
    }

    private var lisbon: SharedLocationFix? { SharedLocationFix(latitude: 38.71, longitude: -9.13, accuracy: 20) }

    func test_aBloodCanReadIt_soTheFirstPointLeaves_andTheSamePlaceWaitsAQuarterHour() async {
        let service = BloodLocationModelTests.FakeBloodLocation()
        let clock = Clock()
        let sut = makeSUT(service: service, fix: FixedFix(lisbon), clock: clock)

        await sut.recordIfDue()
        clock.now = clock.now.addingTimeInterval(5 * 60)
        await sut.recordIfDue()
        clock.now = clock.now.addingTimeInterval(10 * 60)
        await sut.recordIfDue()

        XCTAssertEqual(service.recorded.count, 2)
        XCTAssertEqual(service.recorded.first?.accuracy, 20)
    }

    func test_withoutABlood_nothingLeaves_andTheQuestionIsNotAskedAgainAtOnce() async {
        let service = BloodLocationModelTests.FakeBloodLocation()
        let fix = FixedFix(lisbon)
        let sut = makeSUT(service: service, fix: fix, clock: Clock(), levels: [.friend, .close])

        await sut.recordIfDue()
        await sut.recordIfDue()

        XCTAssertTrue(service.recorded.isEmpty)
        XCTAssertEqual(fix.asked, 1)
    }

    /// Sans Sang, la configuration ne se demande pas (#26653).
    func test_withoutABlood_theConfigurationIsNotRead() async {
        let asked = expectation(description: "configuration lue")
        asked.isInverted = true
        let friend = RelationLink(userId: "u0", effectiveLevel: .friend, grantedByMe: .friend)
        let context = BloodLocationRecorderContext(isEnabled: { asked.fulfill(); return true }, links: { [friend] })
        let sut = BloodLocationRecorder(service: BloodLocationModelTests.FakeBloodLocation(), fixes: FixedFix(lisbon),
                                        context: context, isGhost: { _ in false }, account: { "me" }, now: { Date() })

        await sut.recordIfDue()

        await fulfillment(of: [asked], timeout: 0.1)
    }

    /// La table servie d'abord ; illisible, la dernière gardée sur l'appareil (#26653).
    func test_theConfigurationThatCannotBeRead_fallsBackOnTheKeptOne() async {
        let relations = MockRelationsService()
        let cache = RelationsConfigMemoryCache()
        cache.save(RelationsConfig(levels: [], services: RelationsServiceFlags(bloodLocation: true)))
        relations.configResult = .success(RelationsConfig(levels: [], services: RelationsServiceFlags(bloodLocation: false)))
        let served = await BloodLocationRecorderContext.isEnabled(relations, cache: cache)
        XCTAssertFalse(served)

        relations.configResult = .failure(NSError(domain: "test", code: 503))
        let kept = await BloodLocationRecorderContext.isEnabled(relations, cache: cache)
        XCTAssertTrue(kept)
    }

    func test_ghostFlagOffNoPermissionOrNoAccount_nothingLeaves() async {
        let service = BloodLocationModelTests.FakeBloodLocation()
        await makeSUT(service: service, fix: FixedFix(lisbon), clock: Clock(), ghost: true).recordIfDue()
        await makeSUT(service: service, fix: FixedFix(lisbon), clock: Clock(), enabled: false).recordIfDue()
        await makeSUT(service: service, fix: FixedFix(nil), clock: Clock()).recordIfDue()
        await makeSUT(service: service, fix: FixedFix(lisbon), clock: Clock(), account: nil).recordIfDue()

        XCTAssertTrue(service.recorded.isEmpty)
    }

    func test_aPointTheGatewayDidNotKeep_isOfferedAgainAtTheNextReturn() async {
        let service = BloodLocationModelTests.FakeBloodLocation()
        service.keeps = false
        let sut = makeSUT(service: service, fix: FixedFix(lisbon), clock: Clock())

        await sut.recordIfDue()
        await sut.recordIfDue()

        XCTAssertEqual(service.recorded.count, 2)
    }

    // MARK: - « Où il est » sur la face Actions (planche Autre-Actions)

    func test_whereDetail_saysThePrecisionThenTheTimeLeft() {
        let window = SharedLocationWindow(deadline: t0.addingTimeInterval(42 * 60), now: t0)

        let detail = LocationMapCopy.whereDetail(.neighborhood, window: window)

        XCTAssertTrue(detail.hasPrefix(LocationMapCopy.precisionPill(.neighborhood)))
        XCTAssertTrue(detail.hasSuffix(LocationMapCopy.remaining(window)))
    }

    func test_whereDetail_ofAnEndedShare_neverSaysATimeLeft() {
        let window = SharedLocationWindow(deadline: t0.addingTimeInterval(-5), now: t0)

        XCTAssertEqual(LocationMapCopy.whereDetail(.city, window: window), LocationMapCopy.precisionPill(.city))
    }
}

/// #19851 — des personnes posées au même point s'écartent en éventail : chacune reste visible, avec SON cercle.
final class LocationMapFanTests: XCTestCase {

    func test_pinsAtTheSamePoint_spreadApart_soNoneHidesAnother() {
        let points = ["a", "b", "c", "d"].map { ($0, CGPoint(x: 100, y: 100)) }
        let placed = LocationMapFan.spread(points, minimumDistance: 40)
        XCTAssertEqual(Set(placed.keys), ["a", "b", "c", "d"])
        let values = Array(placed.values)
        for i in values.indices { for j in values.indices where i < j {
            XCTAssertGreaterThanOrEqual(hypot(values[i].x - values[j].x, values[i].y - values[j].y), 39.9)
        } }
    }

    func test_aLonelyPin_staysAtItsServedPoint() {
        let placed = LocationMapFan.spread([("a", CGPoint(x: 10, y: 10)), ("b", CGPoint(x: 300, y: 300))],
                                           minimumDistance: 40)
        XCTAssertEqual(placed["a"], CGPoint(x: 10, y: 10))
        XCTAssertEqual(placed["b"], CGPoint(x: 300, y: 300))
    }

    func test_theFan_isCentredOnTheSharedPoint_andStableForTheSameInput() {
        let points = ["b", "a", "c"].map { ($0, CGPoint(x: 50, y: 80)) }
        let placed = LocationMapFan.spread(points, minimumDistance: 40)
        let cx = placed.values.map(\.x).reduce(0, +) / 3
        let cy = placed.values.map(\.y).reduce(0, +) / 3
        XCTAssertEqual(cx, 50, accuracy: 0.001)
        XCTAssertEqual(cy, 80, accuracy: 0.001)
        XCTAssertEqual(placed, LocationMapFan.spread(points.reversed(), minimumDistance: 40))
    }
}

/// #22664 — au-delà de 30 épingles de personnes à l'écran, les voisines se regroupent en pastille comptée ; la personne
/// choisie ne se regroupe jamais, et sous le seuil rien ne change.
final class LocationMapGroupingTests: XCTestCase {

    private func crowd(_ count: Int, at point: CGPoint, prefix: String) -> [(String, CGPoint)] {
        (0..<count).map { ("\(prefix)\($0)", CGPoint(x: point.x + Double($0 % 5), y: point.y + Double($0 / 5))) }
    }

    private func scattered(_ count: Int) -> [(String, CGPoint)] {
        (0..<count).map { ("s\($0)", CGPoint(x: 1_000 + Double($0) * 200, y: 1_000)) }
    }

    func test_groups_underTheThreshold_leavesEveryPinAlone() {
        let points = crowd(LocationMapGrouping.threshold, at: CGPoint(x: 100, y: 100), prefix: "c")

        let grouped = LocationMapGrouping.groups(points, keepApart: [])

        XCTAssertTrue(grouped.groups.isEmpty)
        XCTAssertEqual(Set(grouped.singles), Set(points.map(\.0)))
    }

    func test_groups_beyondTheThreshold_neighboursBecomeOneCountedGroup() {
        let points = crowd(20, at: CGPoint(x: 100, y: 100), prefix: "c") + scattered(11)

        let grouped = LocationMapGrouping.groups(points, keepApart: [])

        XCTAssertEqual(grouped.groups.count, 1)
        XCTAssertEqual(grouped.groups.first?.ids.count, 20)
        XCTAssertEqual(Set(grouped.singles), Set(scattered(11).map(\.0)))
    }

    func test_groups_theChosenPerson_isNeverGrouped() {
        let points = crowd(20, at: CGPoint(x: 100, y: 100), prefix: "c") + scattered(11)

        let grouped = LocationMapGrouping.groups(points, keepApart: ["c3"])

        XCTAssertTrue(grouped.singles.contains("c3"))
        XCTAssertFalse(grouped.groups.flatMap(\.ids).contains("c3"))
    }

    func test_groups_isStableWhateverTheOrderServed() {
        let points = crowd(20, at: CGPoint(x: 100, y: 100), prefix: "c") + scattered(11)

        XCTAssertEqual(LocationMapGrouping.groups(points, keepApart: []).groups,
                       LocationMapGrouping.groups(points.reversed(), keepApart: []).groups)
    }

    func test_tap_spreadGroup_zoomsOnIt() {
        let members = [("a", UnifiedMapPoint(latitude: 48.85, longitude: 2.35)),
                       ("b", UnifiedMapPoint(latitude: 48.86, longitude: 2.36))]

        XCTAssertEqual(LocationMapGrouping.tap(members), .zoom(["a", "b"]))
    }

    func test_tap_groupAtOnePoint_opensItsFirstPerson_sinceNoZoomCanSplitIt() {
        let members = [("b", UnifiedMapPoint(latitude: 48.85, longitude: 2.35)),
                       ("a", UnifiedMapPoint(latitude: 48.85, longitude: 2.35))]

        XCTAssertEqual(LocationMapGrouping.tap(members), .select("a"))
    }
}
