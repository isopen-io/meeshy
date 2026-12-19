import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// « JUSQU'À L'ARRIVÉE » CÔTÉ ÉMETTEUR (#24709) : pendant un trajet, chaque relevé emporte le temps et la distance qui
/// restent (`position.arrival`, #24706) ; la destination ne part jamais. Une passerelle d'avant refuse la clé
/// (`INVALID`) : le relevé repart sans elle. Arrivé dans le rayon, le trajet se clôt et le partage s'arrête.
@MainActor
final class SharedLocationArrivalEmitterTests: XCTestCase {

    private let alice = "aaaaaaaaaaaaaaaaaaaaaaaa"
    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    private let accepted = SharedLocationStartVerdict.started(expiresAt: Date(timeIntervalSince1970: 2_000_000_000))

    private struct Rig {
        let sut: SharedLocationArrivalTaggingEmitter
        let inner: ScriptedSharedLocationEmitter
        let journeys: SharedLocationJourneyStore
        let estimator: FakeSharedLocationArrivalEstimator
        let arrivals: ArrivalCounter
    }

    final class ArrivalCounter {
        var count = 0
    }

    private func makeRig(journey: Bool = true, now: Date? = nil) -> Rig {
        let inner = ScriptedSharedLocationEmitter()
        let journeys = SharedLocationJourneyStore()
        if journey, let destination = makeJourney() { journeys.begin(destination) }
        let estimator = FakeSharedLocationArrivalEstimator()
        estimator.next = SharedLocationArrivalEstimate(etaSeconds: 720, remainingMeters: 2_400)
        let arrivals = ArrivalCounter()
        let clock = now ?? t0
        let sut = SharedLocationArrivalTaggingEmitter(inner: inner, journeys: journeys, estimator: estimator,
                                                      now: { clock }, onArrived: { arrivals.count += 1 })
        return Rig(sut: sut, inner: inner, journeys: journeys, estimator: estimator, arrivals: arrivals)
    }

    private func makeJourney() -> SharedLocationJourney? {
        SharedLocationJourney(place: SharedPlace(latitude: 48.8738, longitude: 2.2950, name: "  Étoile  "), now: t0)
    }

    private func fix(_ latitude: Double = 48.85, _ longitude: Double = 2.35) throws -> SharedLocationFix {
        try XCTUnwrap(SharedLocationFix(latitude: latitude, longitude: longitude, accuracy: 10))
    }

    private func request(source: SharedLocationPositionSource = .device) throws -> SharedLocationStartRequest {
        try XCTUnwrap(SharedLocationStartRequest(
            recipients: [SharedLocationRecipient(userId: alice, precision: .exact)], duration: .eightHours,
            fix: try fix(), source: source))
    }

    // MARK: - L'envoi

    func test_update_duringAJourney_carriesTheEstimate_andNeverTheDestination() async throws {
        let rig = makeRig()

        let verdict = await rig.sut.update(try fix())

        XCTAssertEqual(verdict, accepted)
        XCTAssertEqual(rig.inner.updates.map(\.arrival), [SharedLocationArrivalEstimate(etaSeconds: 720, remainingMeters: 2_400)])
        let wire = try XCTUnwrap(rig.inner.updates.first?.wire)
        XCTAssertEqual(Set(wire.keys), ["latitude", "longitude", "accuracy", "arrival"])
        XCTAssertEqual(rig.estimator.asked.map { $0.journey.name }, ["Étoile"])
    }

    func test_update_withoutAJourney_sendsThePlainFix_andAsksNothing() async throws {
        let rig = makeRig(journey: false)

        _ = await rig.sut.update(try fix())

        XCTAssertEqual(rig.inner.updates, [try fix()])
        XCTAssertTrue(rig.estimator.asked.isEmpty)
    }

    func test_update_withoutAnEstimate_sendsThePlainFix() async throws {
        let rig = makeRig()
        rig.estimator.next = nil

        _ = await rig.sut.update(try fix())

        XCTAssertEqual(rig.inner.updates, [try fix()])
        XCTAssertNotNil(rig.journeys.current)
    }

    func test_start_fromTheDevice_carriesTheEstimateInItsPosition() async throws {
        let rig = makeRig()

        _ = await rig.sut.start(try request())

        XCTAssertEqual(rig.inner.starts.map(\.carriesArrival), [true])
    }

    func test_aChosenPoint_neverCarriesAnArrival() async throws {
        let rig = makeRig()

        _ = await rig.sut.start(try request(source: .manual))

        XCTAssertEqual(rig.inner.starts, [try request(source: .manual)])
        XCTAssertTrue(rig.estimator.asked.isEmpty)
    }

    func test_aListOnlyStart_sendsOnce_withoutPosition() async throws {
        let rig = makeRig()
        let listOnly = try XCTUnwrap(SharedLocationStartRequest(
            listOnly: [SharedLocationRecipient(userId: alice, precision: .exact)], duration: .eightHours))

        _ = await rig.sut.start(listOnly)

        XCTAssertEqual(rig.inner.starts, [listOnly])
    }

    // MARK: - Rétrocompatibilité : une passerelle d'avant refuse la clé

    func test_anUpdateRefusedInvalid_isResentWithoutArrival_andNoArrivalLeavesForTheRestOfTheShare() async throws {
        let rig = makeRig()
        rig.inner.verdicts = [.refused(.invalid)]

        let verdict = await rig.sut.update(try fix())
        _ = await rig.sut.update(try fix(48.86))

        XCTAssertEqual(verdict, accepted)
        XCTAssertEqual(rig.inner.updates.map { $0.arrival != nil }, [true, false, false])
        XCTAssertEqual(rig.inner.updates[1], try fix())
    }

    func test_aRefusalThatIsNotTheArrivals_leavesTheArrivalOn() async throws {
        let rig = makeRig()
        rig.inner.verdicts = [.refused(.invalid), .refused(.invalid)]

        let verdict = await rig.sut.update(try fix())
        _ = await rig.sut.update(try fix())

        XCTAssertEqual(verdict, .refused(.invalid))
        XCTAssertEqual(rig.inner.updates.map { $0.arrival != nil }, [true, false, true])
    }

    func test_aStartRefusedInvalid_isResentWithoutArrival_withTheSameRecipients() async throws {
        let rig = makeRig()
        rig.inner.verdicts = [.refused(.invalid)]

        let verdict = await rig.sut.start(try request())

        XCTAssertEqual(verdict, accepted)
        XCTAssertEqual(rig.inner.starts.map(\.carriesArrival), [true, false])
        XCTAssertEqual(rig.inner.starts[1], try request())
    }

    // MARK: - La fin du trajet

    func test_reachingTheDestination_sendsTheLastFixWithoutArrival_endsTheJourney_andStopsTheShare() async throws {
        let rig = makeRig()
        _ = await rig.sut.update(try fix())

        _ = await rig.sut.update(try fix(48.8740, 2.2952))

        XCTAssertEqual(rig.inner.updates.map { $0.arrival != nil }, [true, false])
        XCTAssertEqual(rig.inner.updates.last, try fix(48.8740, 2.2952))
        XCTAssertNil(rig.journeys.current)
        XCTAssertEqual(rig.arrivals.count, 1)
    }

    func test_aDestinationChosenWhereIAlreadyAm_neverStopsTheShare() async throws {
        let rig = makeRig()

        _ = await rig.sut.update(try fix(48.8740, 2.2952))
        _ = await rig.sut.update(try fix(48.8739, 2.2951))

        XCTAssertEqual(rig.arrivals.count, 0)
        XCTAssertNotNil(rig.journeys.current)
    }

    func test_anImpreciseFixNearTheDestination_isNotAnArrival() async throws {
        let rig = makeRig()
        _ = await rig.sut.update(try fix())

        _ = await rig.sut.update(try XCTUnwrap(SharedLocationFix(latitude: 48.8740, longitude: 2.2952, accuracy: 800)))

        XCTAssertEqual(rig.arrivals.count, 0)
        XCTAssertNotNil(rig.journeys.current)
    }

    func test_aJourneyOlderThanEightHours_isOver_andNoArrivalLeaves() async throws {
        let rig = makeRig(now: t0.addingTimeInterval(8 * 3600))

        _ = await rig.sut.update(try fix())

        XCTAssertEqual(rig.inner.updates, [try fix()])
        XCTAssertNil(rig.journeys.current)
        XCTAssertEqual(rig.arrivals.count, 0)
    }

    func test_stoppingTheShare_endsTheJourney_andANewShareTriesTheArrivalAgain() async throws {
        let rig = makeRig()
        rig.inner.verdicts = [.refused(.invalid)]
        _ = await rig.sut.update(try fix())

        _ = await rig.sut.stop()
        XCTAssertNil(rig.journeys.current)
        rig.journeys.begin(try XCTUnwrap(makeJourney()))
        _ = await rig.sut.start(try request())

        XCTAssertEqual(rig.inner.stops, 1)
        XCTAssertEqual(rig.inner.starts.map(\.carriesArrival), [true])
    }

    func test_aGatewayThatNoLongerServesTheShare_endsTheJourney() async throws {
        let rig = makeRig()
        rig.inner.verdicts = [.refused(.notSharing)]

        _ = await rig.sut.update(try fix())

        XCTAssertNil(rig.journeys.current)
        XCTAssertEqual(rig.arrivals.count, 0)
    }

    // MARK: - Le trajet et l'itinéraire

    func test_journey_keepsANamedDestination_andBlankNamesAreNone() {
        XCTAssertEqual(makeJourney()?.name, "Étoile")
        XCTAssertNil(SharedLocationJourney(place: SharedPlace(latitude: 1, longitude: 2, name: "  "), now: t0)?.name)
        XCTAssertNil(SharedLocationJourney(place: SharedPlace(latitude: 200, longitude: 2), now: t0))
        XCTAssertEqual(makeJourney()?.until, t0.addingTimeInterval(8 * 3600))
    }

    func test_transport_walksOnFoot_andDrivesOtherwise() {
        XCTAssertEqual(SharedLocationJourneyTransport.of(.walking), .walking)
        XCTAssertEqual(SharedLocationJourneyTransport.of(.running), .walking)
        XCTAssertEqual(SharedLocationJourneyTransport.of(.cycling), .driving)
        XCTAssertEqual(SharedLocationJourneyTransport.of(nil), .driving)
    }

    func test_routePolicy_asksAgainAfterAMinute_aRealMove_orAnotherJourney() throws {
        let journey = try XCTUnwrap(makeJourney())
        let estimate = try XCTUnwrap(SharedLocationArrivalEstimate(etaSeconds: 600, remainingMeters: 5_000))
        let last = SharedLocationArrivalRoutePolicy.Routed(estimate: estimate, at: t0, from: try fix(), journey: journey)
        let other = try XCTUnwrap(SharedLocationJourney(place: SharedPlace(latitude: 48.80, longitude: 2.30), now: t0))

        XCTAssertTrue(SharedLocationArrivalRoutePolicy.needsRoute(from: try fix(), to: journey, now: t0, last: nil))
        XCTAssertFalse(SharedLocationArrivalRoutePolicy.needsRoute(from: try fix(), to: journey, now: t0.addingTimeInterval(59), last: last))
        XCTAssertTrue(SharedLocationArrivalRoutePolicy.needsRoute(from: try fix(), to: journey, now: t0.addingTimeInterval(60), last: last))
        XCTAssertTrue(SharedLocationArrivalRoutePolicy.needsRoute(from: try fix(48.853), to: journey, now: t0.addingTimeInterval(5), last: last))
        XCTAssertTrue(SharedLocationArrivalRoutePolicy.needsRoute(from: try fix(), to: other, now: t0.addingTimeInterval(5), last: last))
    }

    func test_routePolicy_agesTheLastEstimate_neverBelowZero() throws {
        let journey = try XCTUnwrap(makeJourney())
        let estimate = try XCTUnwrap(SharedLocationArrivalEstimate(etaSeconds: 600, remainingMeters: 5_000))
        let last = SharedLocationArrivalRoutePolicy.Routed(estimate: estimate, at: t0, from: try fix(), journey: journey)

        XCTAssertEqual(SharedLocationArrivalRoutePolicy.aged(last, now: t0.addingTimeInterval(45)),
                       SharedLocationArrivalEstimate(etaSeconds: 555, remainingMeters: 5_000))
        XCTAssertEqual(SharedLocationArrivalRoutePolicy.aged(last, now: t0.addingTimeInterval(3_600))?.etaSeconds, 0)
    }
}

@MainActor
final class FakeSharedLocationArrivalEstimator: SharedLocationArrivalEstimating {
    var next: SharedLocationArrivalEstimate?
    private(set) var asked: [(fix: SharedLocationFix, journey: SharedLocationJourney)] = []

    nonisolated deinit {}

    func estimate(from fix: SharedLocationFix, to journey: SharedLocationJourney) async -> SharedLocationArrivalEstimate? {
        asked.append((fix, journey))
        return next
    }
}

/// La puce « Jusqu'à l'arrivée » de la feuille de partage (#24709).
@MainActor
final class ShareMyLocationArrivalChipTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func journey(named name: String? = "Gare de Lyon") -> SharedLocationJourney? {
        SharedLocationJourney(place: SharedPlace(latitude: 48.8443, longitude: 2.3744, name: name), now: t0)
    }

    func test_isOffered_onlyWhenTheGatewayServesIt_andForTheRealPosition() {
        XCTAssertTrue(ShareMyLocationArrivalChip.isOffered(served: true, choosingPoint: false))
        XCTAssertFalse(ShareMyLocationArrivalChip.isOffered(served: false, choosingPoint: false))
        XCTAssertFalse(ShareMyLocationArrivalChip.isOffered(served: true, choosingPoint: true))
    }

    func test_term_aJourneyLastsAtMostEightHours_andOtherwiseTheChosenTermStays() {
        XCTAssertEqual(ShareMyLocationArrivalChip.term(.bounded(.oneHour), destination: journey()), .bounded(.eightHours))
        XCTAssertEqual(ShareMyLocationArrivalChip.term(.untilStopped, destination: journey()), .bounded(.eightHours))
        XCTAssertEqual(ShareMyLocationArrivalChip.term(.bounded(.oneHour), destination: nil), .bounded(.oneHour))
    }

    func test_warnsExactOnly_whenAJourneyMeetsABlurredPrecision() {
        XCTAssertTrue(ShareMyLocationArrivalChip.warnsExactOnly(destination: journey(), precision: .city))
        XCTAssertFalse(ShareMyLocationArrivalChip.warnsExactOnly(destination: journey(), precision: .exact))
        XCTAssertFalse(ShareMyLocationArrivalChip.warnsExactOnly(destination: nil, precision: .city))
    }

    func test_chip_opensTheChoice_thenNamesTheDestination_andRemovesIt() throws {
        let empty = ShareMyLocationArrivalChip.chip(destination: nil)
        XCTAssertEqual(empty.id, ShareMyLocationArrivalChip.id)
        XCTAssertEqual(empty.kind, .action)
        XCTAssertEqual(empty.trailing, .none)

        let chosen = ShareMyLocationArrivalChip.chip(destination: try XCTUnwrap(journey()))
        XCTAssertEqual(chosen.kind, .action)
        XCTAssertEqual(chosen.trailing, .remove)
        XCTAssertTrue(chosen.title.contains("Gare de Lyon"))
        XCTAssertNotEqual(chosen.title, empty.title)
    }
}

/// Le centre et l'arrivée (#24709) : « Jusqu'à l'arrivée » ne s'ouvre que sur l'annonce de la passerelle, et
/// l'arrivée arrête tout le partage que cet appareil publie.
@MainActor
final class SharedLocationCenterArrivalTests: XCTestCase {

    private let alice = "aaaaaaaaaaaaaaaaaaaaaaaa"
    private let me = "cccccccccccccccccccccccc"
    private let t0 = Date(timeIntervalSince1970: 1_000_000)

    private func makeCenter(emitter: FakeSharedLocationEmitter, served: SharedLocationOwnSnapshot?) -> SharedLocationSharingCenter {
        let t0 = self.t0
        let me = self.me
        return SharedLocationSharingCenter(
            emitter: emitter,
            fixes: FakeSharedLocationFixSource(),
            store: FakeSharedLocationRosterStore(),
            now: { t0 },
            owner: me,
            currentAccount: { me },
            wakes: FakeSharedLocationWakeScheduler(),
            served: { served }
        )
    }

    func test_servesArrival_onlyOnceTheGatewayAnnouncesIt() async {
        let silent = makeCenter(emitter: FakeSharedLocationEmitter(), served: SharedLocationOwnSnapshot(recipients: []))
        let announcing = makeCenter(emitter: FakeSharedLocationEmitter(),
                                    served: SharedLocationOwnSnapshot(recipients: [], acceptsArrival: true))

        await silent.sync()
        await announcing.sync()

        XCTAssertFalse(silent.servesArrival)
        XCTAssertTrue(announcing.servesArrival)
    }

    func test_stopForArrival_stopsTheWholeShare() async {
        let emitter = FakeSharedLocationEmitter()
        let center = makeCenter(emitter: emitter, served: SharedLocationOwnSnapshot(recipients: [], acceptsArrival: true))
        await center.sync()
        _ = await center.share(with: alice, precision: .exact, duration: .eightHours)

        let problem = await center.stopForArrival()

        XCTAssertNil(problem)
        XCTAssertEqual(emitter.stops, 1)
        XCTAssertNil(center.entry(for: alice))
    }

    func test_stopForArrival_withoutAShare_sendsNothing() async {
        let emitter = FakeSharedLocationEmitter()
        let center = makeCenter(emitter: emitter, served: SharedLocationOwnSnapshot(recipients: []))

        let problem = await center.stopForArrival()

        XCTAssertNil(problem)
        XCTAssertEqual(emitter.stops, 0)
    }
}
