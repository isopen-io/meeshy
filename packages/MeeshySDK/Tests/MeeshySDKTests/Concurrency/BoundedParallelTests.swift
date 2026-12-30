import XCTest
@testable import MeeshySDK

/// Une sélection de médias se prépare de front, mais jamais toute à la fois : la mémoire est bornée.
@MainActor
final class BoundedParallelTests: XCTestCase {

    @MainActor
    private final class Journal {
        private(set) var started: [Int] = []
        private(set) var finished: [Int] = []
        private(set) var peak = 0

        nonisolated deinit {}

        func start(_ item: Int) {
            started.append(item)
            peak = max(peak, started.count - finished.count)
        }

        func finish(_ item: Int) { finished.append(item) }
    }

    func test_forEach_neverRunsMoreThanTheLimitAtOnce() async {
        let journal = Journal()

        await BoundedParallel.forEach(Array(0..<10), limit: 3) { item in
            journal.start(item)
            await Task.yield()
            journal.finish(item)
        }

        XCTAssertEqual(journal.peak, 3)
        XCTAssertEqual(journal.finished.sorted(), Array(0..<10))
    }

    func test_forEach_startsInTheGivenOrder() async {
        let journal = Journal()

        await BoundedParallel.forEach([4, 1, 3, 2], limit: 2) { item in
            journal.start(item)
            await Task.yield()
            journal.finish(item)
        }

        XCTAssertEqual(journal.started, [4, 1, 3, 2])
    }

    func test_forEach_aSlowItem_doesNotHoldTheOthers() async {
        let journal = Journal()
        var release: CheckedContinuation<Void, Never>?

        await BoundedParallel.forEach([0, 1, 2, 3], limit: 2) { item in
            journal.start(item)
            if item == 0 { await withCheckedContinuation { release = $0 } }
            journal.finish(item)
            if item == 3 { release?.resume() }
        }

        XCTAssertEqual(journal.finished, [1, 2, 3, 0])
    }

    func test_forEach_withNothing_returnsAtOnce() async {
        await BoundedParallel.forEach([Int]()) { _ in XCTFail("rien à préparer") }
    }

    func test_forEach_cancelled_startsNothingMore() async {
        let journal = Journal()
        let run = Task { @MainActor in
            await BoundedParallel.forEach(Array(0..<10), limit: 1) { item in
                journal.start(item)
                try? await Task.sleep(for: .seconds(30))
            }
        }
        while journal.started.isEmpty { await Task.yield() }

        run.cancel()
        await run.value

        XCTAssertEqual(journal.started, [0])
    }

    // MARK: - De front, remis dans l'ordre

    func test_forEachInOrder_deliversInTheGivenOrder_evenWhenTheFirstIsSlow() async {
        let journal = Journal()

        await BoundedParallel.forEachInOrder([40, 1, 20, 1, 1], limit: 3) { delay in
            journal.start(delay)
            try? await Task.sleep(nanoseconds: UInt64(delay) * 1_000_000)
            return "p\(delay)"
        } deliver: { delay, value in
            XCTAssertEqual(value, "p\(delay)")
            journal.finish(delay)
        }

        XCTAssertEqual(journal.finished, [40, 1, 20, 1, 1])
        XCTAssertEqual(journal.peak, 3, "ce qui attend son tour compte : la mémoire reste bornée")
    }

    func test_forEachInOrder_aFailedResult_doesNotHoldTheOthers() async {
        let journal = Journal()

        await BoundedParallel.forEachInOrder([1, 2, 3], limit: 2) { item in
            item == 1 ? nil : item
        } deliver: { _, value in
            if let value { journal.finish(value) }
        }

        XCTAssertEqual(journal.finished, [2, 3])
    }
}

/// Le même plafond pour des travaux lancés un à un.
@MainActor
final class BoundedLaneTests: XCTestCase {

    @MainActor
    private final class Trace {
        var running = 0
        var peak = 0
        var started: [Int] = []

        nonisolated deinit {}
    }

    func test_run_neverExceedsItsPlaces_andServesInOrder() async {
        let lane = BoundedLane(limit: 2)
        let trace = Trace()
        let tasks = (0..<6).map { index in
            Task { @MainActor in
                await lane.run {
                    trace.started.append(index)
                    trace.running += 1
                    trace.peak = max(trace.peak, trace.running)
                    try? await Task.sleep(nanoseconds: 2_000_000)
                    trace.running -= 1
                }
            }
        }
        for task in tasks { await task.value }

        XCTAssertEqual(trace.peak, 2)
        XCTAssertEqual(trace.started, Array(0..<6))
    }

    /// Des places qui se libèrent presque ensemble réveillent les suivants un par un : jamais inversés.
    func test_run_whenPlacesFreeTogether_startsInOrderOfArrival() async {
        let lane = BoundedLane(limit: 3)
        let trace = Trace()
        var tasks: [Task<Void, Never>] = []
        for index in 0..<200 {
            tasks.append(Task { @MainActor in
                await lane.run {
                    trace.started.append(index)
                    trace.running += 1
                    trace.peak = max(trace.peak, trace.running)
                    await Task.yield()
                    trace.running -= 1
                }
            })
            if index.isMultiple(of: 7) { await Task.yield() }
        }
        for task in tasks { await task.value }

        XCTAssertEqual(trace.peak, 3)
        XCTAssertEqual(trace.started, Array(0..<200))
    }
}
