import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Le rattrapage commun des états de mes proches (#26644, #26659) : combien de requêtes, lesquelles, dans quel cas aucune,
/// et le repli sur les routes unitaires contre une passerelle qui ne sert pas encore la route commune.
@MainActor
final class CircleStatesCatchUpTests: XCTestCase {

    /// Retient chaque rafale tant que le témoin n'a pas vu tous ses lecteurs s'y joindre : une ouverture, une rafale.
    private actor Gate {
        private var openings = 0
        private var waiter: CheckedContinuation<Void, Never>?

        func pass() async {
            guard openings == 0 else {
                openings -= 1
                return
            }
            await withCheckedContinuation { waiter = $0 }
        }

        func open() {
            guard let waiter else {
                openings += 1
                return
            }
            self.waiter = nil
            waiter.resume()
        }
    }

    private struct Rig {
        let sut: CircleStatesCatchUp
        let relations: MockRelationsService
        let states: MockRelationStatesService
        let gate: Gate
        let clock: Clock
        let raises: PassthroughSubject<RelationLevelRaisedEvent, Never>
    }

    @MainActor
    private final class Clock {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        nonisolated deinit {}
    }

    /// Les routes unitaires jouées en repli, dans l'ordre.
    private actor UnitReads {
        private(set) var kinds: [RelationStateKind] = []
        func record(_ kind: RelationStateKind) { kinds.append(kind) }
    }

    private struct Down: Error {}

    private func makeSUT(links: [RelationLevel], role: String? = "USER", json: String = #"{"states":{}}"#) throws -> Rig {
        let relations = MockRelationsService()
        relations.linksResult = .success(links.enumerated().map { index, level in
            RelationLink(userId: "u\(index)", effectiveLevel: level, grantedByMe: level)
        })
        let states = MockRelationStatesService()
        states.result = .success(try MockRelationStatesService.snapshot(json))
        let gate = Gate()
        let clock = Clock()
        let raises = PassthroughSubject<RelationLevelRaisedEvent, Never>()
        let sut = CircleStatesCatchUp(
            relations: relations, states: states,
            viewerRole: { role },
            levelEvents: raises.eraseToAnyPublisher(),
            pause: { await gate.pass() },
            now: { clock.now }
        )
        return Rig(sut: sut, relations: relations, states: states, gate: gate, clock: clock, raises: raises)
    }

    private static let sleepAndMotion = """
    {"states":{
      "sleep":{"items":[{"userId":"peer","state":"asleep","since":"2026-12-27T22:00:00.000Z","source":"inferred",
                         "expiresAt":"2026-12-28T10:00:00.000Z"}]},
      "motion":{"items":[]}
    }}
    """

    /// Les états lus ensemble, comme le font les centres réveillés par une même connexion : chacun rend les personnes
    /// servies, `nil` pour une lecture qui a échoué.
    private func readTogether(_ kinds: [RelationStateKind], on rig: Rig, units: UnitReads) async -> [RelationStateKind: [String]?] {
        let reads = kinds.map { kind in
            (kind, Task { try? await rig.sut.read(kind, from: Self.people(of: kind), unit: {
                await units.record(kind)
                return ["unit"]
            }) })
        }
        while rig.sut.waiting.count < Set(kinds).count { await Task.yield() }
        await rig.gate.open()
        var served: [RelationStateKind: [String]?] = [:]
        for (kind, read) in reads { served[kind] = .some(await read.value) }
        return served
    }

    private nonisolated static func people(of kind: RelationStateKind) -> @Sendable (RelationStatesSnapshot) -> [String]? {
        { snapshot in
            switch kind {
            case .sleep: return snapshot.sleep?.map(\.userId)
            case .motion: return snapshot.motion?.map(\.userId)
            case .falls: return snapshot.falls?.map(\.userId)
            case .localTimes: return snapshot.localTimes?.map(\.userId)
            default: return nil
            }
        }
    }

    // MARK: - Une réponse par connexion

    func test_read_aBurstOfCentersIsOneSharedRequest_andEachReceivesItsBlock() async throws {
        let rig = try makeSUT(links: [.blood], json: Self.sleepAndMotion)
        let units = UnitReads()

        let served = await readTogether([.sleep, .motion], on: rig, units: units)

        XCTAssertEqual(rig.states.calls, [[.motion, .sleep]])
        XCTAssertEqual(rig.relations.linksCallCount, 1)
        XCTAssertEqual(served[.sleep], ["peer"])
        XCTAssertEqual(served[.motion], [])
        let fallbacks = await units.kinds
        XCTAssertEqual(fallbacks, [])
    }

    func test_read_theNextConnectionReadsAgain() async throws {
        let rig = try makeSUT(links: [.blood], json: Self.sleepAndMotion)
        let units = UnitReads()
        _ = await readTogether([.sleep], on: rig, units: units)
        _ = await readTogether([.sleep], on: rig, units: units)

        XCTAssertEqual(rig.states.calls, [[.sleep], [.sleep]])
    }

    // MARK: - Aucune lecture sans lien au niveau de l'état

    func test_read_withoutAnyLink_readsNoState_andSaysNobody() async throws {
        let rig = try makeSUT(links: [])
        let units = UnitReads()

        let served = await readTogether([.sleep, .motion, .localTimes], on: rig, units: units)

        XCTAssertEqual(rig.states.calls, [])
        XCTAssertEqual(served[.sleep], [])
        XCTAssertEqual(served[.motion], [])
        XCTAssertEqual(served[.localTimes], [])
        let fallbacks = await units.kinds
        XCTAssertEqual(fallbacks, [])
    }

    func test_read_onlyAsksTheStatesALinkReaches() async throws {
        let rig = try makeSUT(links: [.friend, .close], json: Self.sleepAndMotion)
        let units = UnitReads()

        let served = await readTogether([.sleep, .motion, .falls], on: rig, units: units)

        XCTAssertEqual(rig.states.calls, [[.sleep]])
        XCTAssertEqual(served[.sleep], ["peer"])
        XCTAssertEqual(served[.motion], [])
        XCTAssertEqual(served[.falls], [])
    }

    func test_read_theTeamReadsEveryStateWithoutAnyLink() async throws {
        let rig = try makeSUT(links: [], role: "ANALYST", json: Self.sleepAndMotion)
        let units = UnitReads()

        _ = await readTogether([.sleep, .motion], on: rig, units: units)

        XCTAssertEqual(rig.states.calls, [[.motion, .sleep]])
        XCTAssertEqual(rig.relations.linksCallCount, 0)
    }

    func test_read_linksThatCannotBeRead_proveNoAbsence() async throws {
        let rig = try makeSUT(links: [], json: Self.sleepAndMotion)
        rig.relations.linksResult = .failure(Down())
        let units = UnitReads()

        let served = await readTogether([.sleep, .motion], on: rig, units: units)

        XCTAssertEqual(rig.states.calls, [[.motion, .sleep]])
        XCTAssertEqual(served[.sleep], ["peer"])
    }

    func test_read_linksServedUpToTheirLimit_proveNoAbsence() async throws {
        let rig = try makeSUT(links: Array(repeating: .acquaintance, count: CircleStatesCatchUp.linksServedAtMost),
                              json: Self.sleepAndMotion)

        _ = await readTogether([.motion], on: rig, units: UnitReads())

        XCTAssertEqual(rig.states.calls, [[.motion]])
    }

    // MARK: - Le repli

    func test_read_aMissingBlockReadsItsUnitRouteOnly() async throws {
        let rig = try makeSUT(links: [.blood], json: Self.sleepAndMotion)
        let units = UnitReads()

        let served = await readTogether([.sleep, .motion, .falls], on: rig, units: units)

        let fallbacks = await units.kinds
        XCTAssertEqual(fallbacks, [.falls])
        XCTAssertEqual(served[.falls], ["unit"])
        XCTAssertEqual(served[.sleep], ["peer"])
    }

    func test_read_anOlderGatewayFallsBackToTheUnitRoutes_andIsRemembered() async throws {
        let rig = try makeSUT(links: [.blood])
        rig.states.result = .failure(MeeshyError.server(statusCode: 404, message: "absente"))
        let units = UnitReads()

        let first = await readTogether([.sleep, .motion], on: rig, units: units)
        _ = await readTogether([.sleep], on: rig, units: units)

        XCTAssertEqual(rig.states.calls.count, 1, "l'absence apprise ne se redemande pas à chaque connexion")
        XCTAssertEqual(first[.sleep], ["unit"])
        let fallbacks = await units.kinds
        XCTAssertEqual(fallbacks.filter { $0 == .sleep }.count, 2)
        XCTAssertEqual(fallbacks.filter { $0 == .motion }.count, 1)
    }

    func test_read_anUpgradedGatewayIsTriedAgainLater() async throws {
        let rig = try makeSUT(links: [.blood])
        rig.states.result = .failure(MeeshyError.server(statusCode: 404, message: "absente"))
        _ = await readTogether([.sleep], on: rig, units: UnitReads())
        rig.states.result = .success(try MockRelationStatesService.snapshot(Self.sleepAndMotion))
        rig.clock.now = rig.clock.now.addingTimeInterval(CircleStatesCatchUp.olderGatewayLifetime + 1)

        let served = await readTogether([.sleep], on: rig, units: UnitReads())

        XCTAssertEqual(rig.states.calls.count, 2)
        XCTAssertEqual(served[.sleep], ["peer"])
    }

    func test_read_aBrokenCommonRouteFallsBackThisTimeOnly() async throws {
        let rig = try makeSUT(links: [.blood])
        rig.states.result = .failure(MeeshyError.server(statusCode: 500, message: "panne"))
        let units = UnitReads()

        let first = await readTogether([.sleep], on: rig, units: units)
        _ = await readTogether([.sleep], on: rig, units: units)

        XCTAssertEqual(first[.sleep], ["unit"])
        XCTAssertEqual(rig.states.calls.count, 2)
    }

    func test_read_offlineOrLimited_failsWithoutFloodingTheUnitRoutes() async throws {
        for error in [MeeshyError.network(.noConnection), .server(statusCode: 429, message: ""), .server(statusCode: 503, message: "")] {
            let rig = try makeSUT(links: [.blood])
            rig.states.result = .failure(error)
            let units = UnitReads()

            let served = await readTogether([.sleep], on: rig, units: units)

            XCTAssertEqual(served[.sleep], .some(nil), "le centre garde ce qu'il tient")
            let fallbacks = await units.kinds
            XCTAssertEqual(fallbacks, [])
        }
    }

    // MARK: - Une élévation relance

    func test_opened_aRaiseReopensOnlyTheStatesItReaches() throws {
        let rig = try makeSUT(links: [])
        var opened: [RelationStateKind] = []
        let subscriptions = [RelationStateKind.localTimes, .sleep, .falls].map { kind in
            rig.sut.source(kind, from: Self.people(of: kind), unit: { [] }).opened.sink { _ in opened.append(kind) }
        }

        rig.raises.send(RelationLevelRaisedEvent(userId: "peer", level: .close, at: nil))

        XCTAssertEqual(opened.count, 2)
        XCTAssertEqual(Set(opened), [.localTimes, .sleep], "aucun ordre n'est promis entre abonnés")
        subscriptions.forEach { $0.cancel() }
    }

    func test_aRaise_makesTheCenterCatchUp_withoutANewConnection() async {
        let service = MockSleepService()
        let raised = PassthroughSubject<Void, Never>()
        let store = SleepStateStore(persistence: MemorySleepStatePersistence(), now: { Date() })
        let served = [SleepState(userId: "peer", state: .asleep, since: Date(), source: .inferred,
                                 expiresAt: Date().addingTimeInterval(3_600))]
        let sut = SleepCenter(
            store: store, announcer: CloseOneAnnouncerSpy(),
            consent: SleepConsentStore(settings: MockSleepService.unconsented),
            service: service, journal: MemorySleepJournal(),
            viewerId: { "me" }, displayName: { _ in nil }, isCharging: { nil },
            updatedEvents: Empty().eraseToAnyPublisher(), clearedEvents: Empty().eraseToAnyPublisher(),
            becameActive: Empty().eraseToAnyPublisher(), wentInactive: Empty().eraseToAnyPublisher(),
            chargeChanges: Empty().eraseToAnyPublisher(), connected: Empty().eraseToAnyPublisher(),
            states: CircleStateSource(read: { served }, opened: raised.eraseToAnyPublisher())
        )

        raised.send(())
        await sut.settle()

        XCTAssertEqual(store.state(for: "peer")?.state, .asleep)
    }
}
