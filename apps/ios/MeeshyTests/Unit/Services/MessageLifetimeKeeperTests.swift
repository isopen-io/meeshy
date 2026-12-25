import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// #26334 — **l'appareil retire lui-même un message au bout de sa durée de vie**, réseau ou pas : un seul réveil,
/// sur la plus proche des échéances, jamais armé sur une échéance lointaine.
@MainActor
final class MessageLifetimeKeeperTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private struct BaseClosed: Error {}

    /// Ce que la base sait : des échéances, dont un balayage retire les passées.
    @MainActor
    private final class Base {
        nonisolated deinit {}
        var deadlines: [Date]
        var isClosed = false
        var keepsWhatItSweeps = false
        private(set) var sweeps = 0
        private(set) var waits: [TimeInterval] = []
        private(set) var interrupted = 0
        private(set) var swept: [String] = []
        var withdrawn: [String] = []

        init(deadlines: [Date]) { self.deadlines = deadlines }

        func next() throws -> Date? {
            guard !isClosed else { throw BaseClosed() }
            return deadlines.min()
        }

        func sweep(at now: Date) -> [DepartedMessage] {
            sweeps += 1
            guard !keepsWhatItSweeps else { return [] }
            let lapsed = deadlines.filter { $0 <= now }
            deadlines.removeAll { $0 <= now }
            let departed = lapsed.indices.map { DepartedMessage(localId: "cid-\($0)", serverId: "m-\($0)", conversationId: "c") }
            swept += departed.map(\.id)
            return departed
        }

        /// Ne rend la main qu'une fois interrompu : le témoin n'attend jamais l'échéance.
        func sleep(_ wait: TimeInterval) async -> Bool {
            waits.append(wait)
            let elapsed = await cancellableSleep(for: .seconds(30))
            if !elapsed { interrupted += 1 }
            return elapsed
        }
    }

    private func makeSUT(deadlines: [Date] = []) -> (sut: MessageLifetimeKeeper, base: Base) {
        let base = Base(deadlines: deadlines)
        let now = self.now
        let steps = MessageLifetimeKeeper.Steps(
            nextDeadline: { try base.next() },
            sweep: { base.sweep(at: $0) },
            withdraw: { base.withdrawn += $0.map(\.id) },
            sleep: { await base.sleep($0) },
            now: { now }
        )
        return (MessageLifetimeKeeper(steps: steps), base)
    }

    private func settle(_ condition: () -> Bool) async -> Bool {
        await MessageStoreObservationHelper.awaitCondition(timeout: 5, condition)
    }

    // MARK: - Une passe

    func test_pass_noDeadline_asksForNoWakeUp() async {
        let (sut, base) = makeSUT()

        let wait = await sut.pass()

        XCTAssertNil(wait)
        XCTAssertEqual(base.sweeps, 0)
    }

    func test_pass_deadlinesAhead_waitsForTheClosest_andRemovesNothing() async {
        let (sut, base) = makeSUT(deadlines: [now.addingTimeInterval(600), now.addingTimeInterval(90)])

        let wait = await sut.pass()

        XCTAssertEqual(wait, 90)
        XCTAssertEqual(base.sweeps, 0)
    }

    func test_pass_deadlineYearsAhead_waitsAnHourAtMost() async {
        let (sut, _) = makeSUT(deadlines: [now.addingTimeInterval(5 * 365 * 86_400)])

        let wait = await sut.pass()

        XCTAssertEqual(wait, 3_600)
    }

    func test_pass_lapsedMessages_leaveAtOnce_thenTheNextDeadlineIsAwaited() async {
        let (sut, base) = makeSUT(deadlines: [now.addingTimeInterval(-5), now, now.addingTimeInterval(30)])

        let wait = await sut.pass()

        XCTAssertEqual(base.swept, ["m-0", "m-1"])
        XCTAssertEqual(wait, 30)
    }

    func test_pass_baseThatRefuses_isAskedAgainLater() async {
        let (sut, base) = makeSUT(deadlines: [now.addingTimeInterval(-5)])
        base.isClosed = true

        let wait = await sut.pass()

        XCTAssertEqual(wait, MessageLifetimeKeeper.retryDelay)
        XCTAssertTrue(base.swept.isEmpty)
    }

    func test_pass_sweepThatRemovesNothing_isAskedAgainLater_neverInALoop() async {
        let (sut, base) = makeSUT(deadlines: [now.addingTimeInterval(-5)])
        base.keepsWhatItSweeps = true

        let wait = await sut.pass()

        XCTAssertEqual(wait, MessageLifetimeKeeper.retryDelay)
        XCTAssertEqual(base.sweeps, 1)
    }

    // MARK: - Un seul réveil

    func test_refresh_replacesTheRunningWait() async {
        let (sut, base) = makeSUT(deadlines: [now.addingTimeInterval(90)])
        sut.refresh()
        let first = await settle { base.waits == [90] }
        base.deadlines = [now.addingTimeInterval(10)]

        sut.refresh()

        let second = await settle { base.waits == [90, 10] && base.interrupted == 1 }
        XCTAssertTrue(first)
        XCTAssertTrue(second, "attentes : \(base.waits), interrompues : \(base.interrupted)")
        base.deadlines = []
        sut.refresh()
    }

    func test_follow_anAccountAWriteOrAResumedBase_recomputeTheWait() async {
        let center = NotificationCenter()
        let accounts = PassthroughSubject<Bool, Never>()
        let (sut, base) = makeSUT(deadlines: [now.addingTimeInterval(45)])
        sut.follow(center, accounts: accounts.eraseToAnyPublisher())

        accounts.send(true)
        let afterAccount = await settle { base.waits.count == 1 }
        center.post(name: .messageStoreShouldRefresh, object: nil)
        let afterWrite = await settle { base.waits.count == 2 }
        center.post(name: DatabaseSuspension.didResume, object: nil)
        let afterResume = await settle { base.waits.count == 3 }

        XCTAssertTrue(afterAccount, "un compte ouvert")
        XCTAssertTrue(afterWrite, "une écriture dans la base")
        XCTAssertTrue(afterResume, "une base reprise, au retour au premier plan")
        base.deadlines = []
        sut.refresh()
    }

    // MARK: - Le reste de l'appareil

    /// La base annonce tout ce qui part, à l'échéance ou parce que le serveur l'a dit : un seul chemin pour les deux.
    func test_follow_whatTheBaseSaysHasLeft_leavesTheRestOfTheDevice() async {
        let center = NotificationCenter()
        let (sut, base) = makeSUT()
        sut.follow(center, accounts: Empty<Bool, Never>().eraseToAnyPublisher())

        center.post(name: .messageStoreShouldRefresh, object: nil, userInfo: ["conversationId": "c"])
        center.post(name: .messageStoreShouldRefresh, object: nil, userInfo: [
            "conversationId": "c", "departed": [DepartedMessage(localId: "cid-1", serverId: "m-1", conversationId: "c")]
        ])
        let withdrawn = await settle { !base.withdrawn.isEmpty }

        XCTAssertTrue(withdrawn)
        XCTAssertEqual(base.withdrawn, ["m-1"], "une écriture ordinaire ne retire rien")
        sut.refresh()
    }
}
