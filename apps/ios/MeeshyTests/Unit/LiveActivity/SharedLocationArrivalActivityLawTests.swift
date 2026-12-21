import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// **L'heure d'arrivée d'un Proche vit dans l'îlot et sur l'écran verrouillé** (#24881) : une Activité à la fois, pour
/// un Proche nommé, tant que son arrivée est servie en précision exacte, sans jamais une coordonnée.
@MainActor
final class SharedLocationArrivalActivityLawTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func entry(
        arrivingIn minutes: Double? = 12,
        meters: Int = 2_400,
        precision: SharedLocationPrecision = .exact,
        deadlineMinutes: Double = 60
    ) -> SharedLocationEntry {
        SharedLocationEntry(
            latitude: 38.711,
            longitude: -9.13,
            precision: precision,
            radiusMeters: 10,
            updatedAt: now,
            deadline: now.addingTimeInterval(deadlineMinutes * 60),
            circle: .close,
            arrival: minutes.flatMap { SharedLocationArrival(arrivesAt: now.addingTimeInterval($0 * 60), remainingMeters: meters) }
        )
    }

    private func person(_ id: String, _ name: String) -> CirclePerson {
        CirclePerson(id: id, name: name, username: "\(id).u", avatarURL: nil)
    }

    private func step(
        _ shown: SharedLocationArrivalActivityLaw.Shown?,
        shares: [String: SharedLocationEntry],
        people: [String: CirclePerson],
        at instant: Date? = nil
    ) -> SharedLocationArrivalActivityLaw.Step {
        SharedLocationArrivalActivityLaw.step(shown: shown, shares: shares, people: people, now: instant ?? now)
    }

    func test_aNamedCloseOneArriving_opensTheArrival_withTheGatewayShapedState() {
        let result = step(nil, shares: ["leo": entry()], people: ["leo": person("leo", "Léo Marchetti")])

        guard case .start(let shown) = result.action else { return XCTFail("l'Activité doit s'ouvrir") }
        XCTAssertEqual(shown.identity.userId, "leo")
        XCTAssertEqual(shown.identity.initials, "LM")
        XCTAssertEqual(shown.state, SharedLocationArrivalActivityState(arrivesAtUnix: 1_800_000_720, remainingMeters: 2_400))
        XCTAssertEqual(result.shown, shown)
    }

    func test_aShareWithoutArrival_opensNothing() {
        let result = step(nil, shares: ["leo": entry(arrivingIn: nil)], people: ["leo": person("leo", "Léo")])
        XCTAssertNil(result.shown)
        XCTAssertEqual(result.action, .none)
    }

    func test_anArrivalAtACoarserPrecision_opensNothing_evenIfServed() {
        let result = step(nil, shares: ["leo": entry(precision: .neighborhood)], people: ["leo": person("leo", "Léo")])
        XCTAssertEqual(result.action, .none, "seul le lecteur exact suit une arrivée")
    }

    func test_anUnnamedSharer_waits() {
        XCTAssertEqual(step(nil, shares: ["leo": entry()], people: [:]).action, .none)
    }

    func test_aNewFix_updatesTheTimeAndDistance() throws {
        let people = ["leo": person("leo", "Léo")]
        let opened = try XCTUnwrap(step(nil, shares: ["leo": entry()], people: people).shown)

        let result = step(opened, shares: ["leo": entry(arrivingIn: 9, meters: 1_700)], people: people)

        guard case .update(let shown) = result.action else { return XCTFail("l'heure doit se mettre à jour") }
        XCTAssertEqual(shown.state.remainingMeters, 1_700)
        XCTAssertEqual(shown.state.arrivesAtUnix, 1_800_000_540)
    }

    func test_theSameArrival_sendsNothing() throws {
        let people = ["leo": person("leo", "Léo")]
        let opened = try XCTUnwrap(step(nil, shares: ["leo": entry()], people: people).shown)
        XCTAssertEqual(step(opened, shares: ["leo": entry()], people: people).action, .none)
    }

    func test_theArrivalDisappearing_endsTheActivity() throws {
        let people = ["leo": person("leo", "Léo")]
        let opened = try XCTUnwrap(step(nil, shares: ["leo": entry()], people: people).shown)

        XCTAssertEqual(step(opened, shares: ["leo": entry(arrivingIn: nil)], people: people).action, .end, "arrivé")
        XCTAssertEqual(step(opened, shares: ["leo": entry(precision: .city)], people: people).action, .end, "précision baissée")
        XCTAssertEqual(step(opened, shares: [:], people: people).action, .end, "partage fini, blocage ou fantôme")
        XCTAssertEqual(step(opened, shares: ["leo": entry(deadlineMinutes: 1)], people: people,
                            at: now.addingTimeInterval(120)).action, .end, "échéance passée")
    }

    func test_theShownCloseOne_staysShown_whileAnotherArrivesSooner() throws {
        let people = ["leo": person("leo", "Léo"), "ana": person("ana", "Ana")]
        let opened = try XCTUnwrap(step(nil, shares: ["leo": entry(arrivingIn: 20)], people: people).shown)

        let result = step(opened, shares: ["leo": entry(arrivingIn: 20), "ana": entry(arrivingIn: 3)], people: people)

        XCTAssertEqual(result.shown?.identity.userId, "leo", "l'îlot ne saute pas d'un visage à l'autre")
        XCTAssertEqual(result.action, .none)
    }

    func test_whenTheShownArrives_theNextSoonestTakesItsPlace() throws {
        let people = ["leo": person("leo", "Léo"), "ana": person("ana", "Ana"), "zoe": person("zoe", "Zoé")]
        let opened = try XCTUnwrap(step(nil, shares: ["leo": entry(arrivingIn: 2)], people: people).shown)

        let result = step(opened, shares: ["leo": entry(arrivingIn: nil), "ana": entry(arrivingIn: 30), "zoe": entry(arrivingIn: 8)],
                          people: people)

        guard case .replace(let next) = result.action else { return XCTFail("l'arrivée suivante doit prendre la place") }
        XCTAssertEqual(next.identity.userId, "zoe")
    }

    func test_theEndState_hasTheGatewayEndShape_andShowsNoTime() {
        let ended = SharedLocationArrivalActivityLaw.ended(at: now)
        XCTAssertNil(ended.arrivesAtUnix)
        XCTAssertNil(ended.remainingMeters)
        XCTAssertNotNil(ended.endedAt)
        XCTAssertNil(ended.arrivesAt)
    }

    // MARK: - Le fil APNs

    func test_theGatewayUpdatePayload_decodesIntoTheState() throws {
        let state = try JSONDecoder().decode(SharedLocationArrivalActivityState.self,
                                             from: Data(#"{"arrivesAtUnix":1800000720,"remainingMeters":2400}"#.utf8))
        XCTAssertEqual(state.arrivesAt, Date(timeIntervalSince1970: 1_800_000_720))
        XCTAssertEqual(state.remainingMeters, 2_400)
    }

    func test_theGatewayEndPayload_decodesIntoTheState() throws {
        let state = try JSONDecoder().decode(SharedLocationArrivalActivityState.self,
                                             from: Data(#"{"endedAt":"2027-01-15T08:00:00.000Z"}"#.utf8))
        XCTAssertEqual(state.endedAt, "2027-01-15T08:00:00.000Z")
        XCTAssertNil(state.arrivesAt)
    }

    func test_theStateTheAppEncodes_carriesNoCoordinate() throws {
        let state = SharedLocationArrivalActivityLaw.state(of: try XCTUnwrap(entry().arrival))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(state)) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["arrivesAtUnix", "remainingMeters"])
    }

    // MARK: - Le jeton part au nom du Proche montré

    func test_theTokenOfTheOpenedActivity_isRegisteredForItsCloseOne_asAnArrivalToken() async throws {
        let tokens = RecordingLiveActivityTokens()
        let host = RecordingArrivalHost()
        let shares = PassthroughSubject<[String: SharedLocationEntry], Never>()
        let coordinator = SharedLocationArrivalLiveActivityCoordinator(resolver: FixedPeople(["leo": person("leo", "Léo")]),
                                                                       tokens: tokens, now: { [now] in now })
        coordinator.bind(host, shares: shares.eraseToAnyPublisher())

        shares.send(["leo": entry()])
        try await waitUntil { host.started.count == 1 }
        host.onStarted?("act-1")
        host.onPushToken?("act-1", Data([0xAB]))
        host.onPushToken?("stale", Data([0xCD]))
        try await waitUntil { tokens.calls.count == 1 }
        try await Task.sleep(nanoseconds: 30_000_000)

        XCTAssertEqual(tokens.calls, ["shared-location-arrival:leo:ab"])
    }

    func test_whenTheArrivalEnds_theActivityCloses_andALaterTokenGoesNowhere() async throws {
        let tokens = RecordingLiveActivityTokens()
        let host = RecordingArrivalHost()
        let shares = PassthroughSubject<[String: SharedLocationEntry], Never>()
        let coordinator = SharedLocationArrivalLiveActivityCoordinator(resolver: FixedPeople(["leo": person("leo", "Léo")]),
                                                                       tokens: tokens, now: { [now] in now })
        coordinator.bind(host, shares: shares.eraseToAnyPublisher())

        shares.send(["leo": entry()])
        try await waitUntil { host.started.count == 1 }
        host.onStarted?("act-1")
        shares.send(["leo": entry(arrivingIn: nil)])
        try await waitUntil { host.ended.count == 1 }
        host.onPushToken?("act-1", Data([0xAB]))
        try await Task.sleep(nanoseconds: 30_000_000)

        XCTAssertNotNil(host.ended.first?.endedAt)
        XCTAssertEqual(tokens.calls, [], "aucun jeton ne part pour une Activité close")
    }

    private func waitUntil(_ condition: () -> Bool) async throws {
        for _ in 0..<400 where !condition() {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertTrue(condition(), "condition jamais atteinte")
    }
}

// MARK: - Doubles

private nonisolated struct FixedPeople: CirclePeopleResolving {
    let known: [String: CirclePerson]
    init(_ known: [String: CirclePerson]) { self.known = known }
    func people(for ids: [String]) async -> [String: CirclePerson] { known.filter { ids.contains($0.key) } }
}

private nonisolated final class RecordingLiveActivityTokens: LiveActivityTokenProviding, @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [String] = []
    var calls: [String] { lock.withLock { recorded } }

    func register(kind: LiveActivityTokenKind, subjectUserId: String, token: Data) async throws -> Date? {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        lock.withLock { recorded.append("\(kind.rawValue):\(subjectUserId):\(hex)") }
        return nil
    }
}

@MainActor
private final class RecordingArrivalHost: LiveActivityHostProviding {
    typealias State = SharedLocationArrivalActivityState
    var isRunning = false
    var activityID: String?
    var onStarted: ((String) -> Void)?
    var onPushToken: ((String, Data) -> Void)?
    private(set) var started: [State] = []
    private(set) var updated: [State] = []
    private(set) var ended: [State] = []

    func endOrphans() {}
    func start(_ state: State) { isRunning = true; started.append(state) }
    func update(_ state: State) { updated.append(state) }
    func end(_ state: State, dismissAfter delay: TimeInterval) { isRunning = false; ended.append(state) }
}
