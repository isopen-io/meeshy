import XCTest
@testable import MeeshyUI

/// **La part reçue d'un média iCloud se dit pendant qu'il se télécharge** (#26814).
final class PickedMediaTransferTests: XCTestCase {

    /// Un chargement système que le témoin fait avancer et finit lui-même.
    private final class SystemLoad: @unchecked Sendable {
        let progress = Progress(totalUnitCount: 1_000)
        private let lock = NSLock()
        private var completion: (@Sendable (Result<String?, any Error>) -> Void)?

        var hasStarted: Bool { lock.withLock { completion != nil } }

        func start(_ completion: @escaping @Sendable (Result<String?, any Error>) -> Void) -> Progress {
            lock.withLock { self.completion = completion }
            return progress
        }

        func finish(_ result: Result<String?, any Error>) {
            lock.withLock { completion }?(result)
        }
    }

    private final class Journal<Entry: Sendable>: @unchecked Sendable {
        private let lock = NSLock()
        private var kept: [Entry] = []
        var entries: [Entry] { lock.withLock { kept } }
        func note(_ entry: Entry) { lock.withLock { kept.append(entry) } }
    }

    private func wait(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        for _ in 0..<500 where !condition() { try await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertTrue(condition(), "La condition n'est jamais devenue vraie.", file: file, line: line)
    }

    private func transfer(_ load: SystemLoad, parts: Journal<Double>, late: Journal<String>) -> Task<String?, any Error> {
        Task {
            try await PickedMediaTransfer.run(onReceived: { parts.note($0) }, discardLate: { late.note($0) },
                                              start: { load.start($0) })
        }
    }

    func test_run_saysEachWholePercentOnce_andNeverGoesBack() async throws {
        let load = SystemLoad(), parts = Journal<Double>(), late = Journal<String>()
        let task = transfer(load, parts: parts, late: late)
        try await wait { load.hasStarted }

        load.progress.completedUnitCount = 230
        try await wait { parts.entries.count == 1 }
        for units: Int64 in [232, 200, 610] { load.progress.completedUnitCount = units }
        try await wait { parts.entries.count == 2 }
        load.finish(.success("film"))

        let value = try await task.value
        XCTAssertEqual(value, "film")
        XCTAssertEqual(parts.entries, [0.23, 0.61])
        XCTAssertTrue(late.entries.isEmpty)
    }

    func test_run_staysSilent_whenTheSystemMeasuresNothing() async throws {
        let load = SystemLoad(), parts = Journal<Double>(), late = Journal<String>()
        let task = transfer(load, parts: parts, late: late)
        try await wait { load.hasStarted }

        load.progress.completedUnitCount = 1_000
        load.finish(.success("photo"))

        let value = try await task.value
        XCTAssertEqual(value, "photo")
        XCTAssertTrue(parts.entries.isEmpty, "Ni 0 ni 100 % : l'hôte garde l'anneau qu'il montrait.")
    }

    func test_cancel_stopsTheSystemAndReturnsAtOnce_thenDiscardsALateValue() async throws {
        let load = SystemLoad(), parts = Journal<Double>(), late = Journal<String>()
        let task = transfer(load, parts: parts, late: late)
        try await wait { load.hasStarted }

        task.cancel()
        do {
            _ = try await task.value
            XCTFail("Une tâche annulée ne rend aucune valeur.")
        } catch {
            XCTAssertTrue(error is CancellationError)
        }
        try await wait { load.progress.isCancelled }

        load.finish(.success("film"))
        load.progress.completedUnitCount = 500
        XCTAssertEqual(late.entries, ["film"], "Le fichier arrivé trop tard est jeté, pas oublié dans le tmp.")
        XCTAssertTrue(parts.entries.isEmpty)
    }

    func test_run_throwsWhatTheSystemRefuses() async throws {
        let load = SystemLoad(), parts = Journal<Double>(), late = Journal<String>()
        let task = transfer(load, parts: parts, late: late)
        try await wait { load.hasStarted }

        load.finish(.failure(URLError(.notConnectedToInternet)))
        do {
            _ = try await task.value
            XCTFail("Un refus du système remonte à l'appelant.")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet)
        }
    }
}
