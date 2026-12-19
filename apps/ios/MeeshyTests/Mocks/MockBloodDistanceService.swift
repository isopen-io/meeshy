import Foundation
import MeeshySDK
@testable import Meeshy

/// `BloodDistanceServiceProviding` en mémoire : le rattrapage rend ce qu'on lui a dit et compte ses appels.
final class MockBloodDistanceService: BloodDistanceServiceProviding, @unchecked Sendable {
    private let lock = NSLock()

    var snapshotResult: Result<[BloodDistanceState], Error> = .success([])
    private var snapshots = 0

    var snapshotCallCount: Int { lock.withLock { snapshots } }

    func snapshot() async throws -> [BloodDistanceState] {
        let result = lock.withLock {
            snapshots += 1
            return snapshotResult
        }
        return try result.get()
    }

    func reset() {
        lock.withLock {
            snapshots = 0
            snapshotResult = .success([])
        }
    }
}

/// La persistance du store des distances, en mémoire.
final class MemoryBloodDistancePersistence: BloodDistancePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [BloodDistanceState] = []

    var saved: [BloodDistanceState] { lock.withLock { stored } }
    func load() -> [BloodDistanceState] { lock.withLock { stored } }
    func save(_ states: [BloodDistanceState]) { lock.withLock { stored = states } }
}
