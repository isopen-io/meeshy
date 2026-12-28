import XCTest
@testable import MeeshySDK

/// Une lecture partagée (#26653) : des appelants simultanés ou rapprochés ne font qu'une requête, et un changement appris
/// entre-temps ne se voit jamais répondre par une lecture partie avant lui.
final class SharedReadTests: XCTestCase {

    /// Une requête que le témoin retient puis relâche, et qui compte ses départs.
    private actor HeldFetch {
        private(set) var departures = 0
        private var waiters: [CheckedContinuation<Void, Never>] = []

        func fetch() async -> Int {
            departures += 1
            let number = departures
            await withCheckedContinuation { waiters.append($0) }
            return number
        }

        func waitForDeparture(_ count: Int) async {
            while departures < count { await Task.yield() }
        }

        func release() {
            waiters.forEach { $0.resume() }
            waiters = []
        }
    }

    private struct Down: Error {}

    private final class Clock: Sendable {
        private let instant = Locked(Date(timeIntervalSince1970: 1_800_000_000))
        var now: Date { instant.read { $0 } }
        func advance(_ seconds: TimeInterval) { instant.mutate { $0 = $0.addingTimeInterval(seconds) } }
    }

    private final class Counter: Sendable {
        private let count = Locked(0)
        var value: Int { count.read { $0 } }
        func next() -> Int { count.mutate { $0 += 1; return $0 } }
    }

    func test_value_simultaneousCallersShareOneFetch() async throws {
        let read = SharedRead<Int>(freshness: 0)
        let held = HeldFetch()
        let first = Task { try await read.value { await held.fetch() } }
        await held.waitForDeparture(1)
        let second = Task { try await read.value { await held.fetch() } }
        for _ in 0..<20 { await Task.yield() }
        await held.release()

        let values = try await [first.value, second.value]

        XCTAssertEqual(values, [1, 1])
        let departures = await held.departures
        XCTAssertEqual(departures, 1)
    }

    func test_value_servesTheKeptAnswerWithinFreshness_thenReadsAgain() async throws {
        let clock = Clock()
        let fetches = Counter()
        let read = SharedRead<Int>(freshness: 10, now: { clock.now })

        let first = try await read.value { fetches.next() }
        clock.advance(9)
        let within = try await read.value { fetches.next() }
        clock.advance(2)
        let after = try await read.value { fetches.next() }

        XCTAssertEqual([first, within, after], [1, 1, 2])
    }

    func test_value_aFailureIsNotKept() async throws {
        let read = SharedRead<Int>(freshness: 10)
        do {
            _ = try await read.value { throw Down() }
            XCTFail("la lecture devait échouer")
        } catch is Down {}

        let next = try await read.value { 7 }

        XCTAssertEqual(next, 7)
    }

    func test_forget_theNextCallerNeverReceivesTheReadAlreadyInFlight() async throws {
        let read = SharedRead<Int>(freshness: 10)
        let held = HeldFetch()
        let before = Task { try await read.value { await held.fetch() } }
        await held.waitForDeparture(1)
        read.forget()
        let after = Task { try await read.value { await held.fetch() } }
        await held.waitForDeparture(2)
        await held.release()

        let values = try await [before.value, after.value]
        let kept = try await read.value { 99 }

        XCTAssertEqual(values, [1, 2])
        XCTAssertEqual(kept, 2, "la lecture partie avant l'oubli ne remplace pas la plus récente")
    }

    func test_value_anotherScopeNeverReceivesTheAnswerOfTheFirst() async throws {
        let read = SharedRead<Int>(freshness: 10)

        let mine = try await read.value(scope: "a") { 1 }
        let theirs = try await read.value(scope: "b") { 2 }

        XCTAssertEqual([mine, theirs], [1, 2])
    }
}
