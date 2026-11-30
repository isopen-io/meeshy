import Foundation
import MeeshySDK
@testable import Meeshy

/// `LocalTimeServiceProviding` en mémoire : chaque route rend ce qu'on lui a dit et compte ses appels.
final class MockLocalTimeService: LocalTimeServiceProviding, @unchecked Sendable {
    private let lock = NSLock()

    /// `nil` = le rapport est rangé tel quel (`.stored(timeZone:)` du fuseau reçu).
    var reportResult: LocalTimeReportOutcome?
    var snapshotResult: Result<[LocalTimeState], Error> = .success([])
    var emitterSettingsResult: Result<LocalTimeEmitterSettings, Error> = .success(LocalTimeEmitterSettings(sharingEnabled: true))
    var updateEmitterSettingsResult: Result<LocalTimeEmitterSettings, Error>?
    /// Joué PENDANT le rattrapage, avant sa réponse : ce qui arrive à l'app pendant qu'un instantané est en vol.
    var snapshotHook: (@MainActor @Sendable () -> Void)?

    private var reports: [String] = []
    private var snapshots = 0
    private var emitterUpdates: [Bool] = []

    var reportCalls: [String] { lock.withLock { reports } }
    var snapshotCallCount: Int { lock.withLock { snapshots } }
    var updateEmitterSettingsCalls: [Bool] { lock.withLock { emitterUpdates } }

    func report(timeZone: String) async -> LocalTimeReportOutcome {
        lock.withLock {
            reports.append(timeZone)
            return reportResult ?? .stored(timeZone: timeZone)
        }
    }

    func snapshot() async throws -> [LocalTimeState] {
        lock.withLock { snapshots += 1 }
        if let snapshotHook { await snapshotHook() }
        return try snapshotResult.get()
    }

    func emitterSettings() async throws -> LocalTimeEmitterSettings { try emitterSettingsResult.get() }

    func updateEmitterSettings(sharingEnabled: Bool) async throws -> LocalTimeEmitterSettings {
        lock.withLock { emitterUpdates.append(sharingEnabled) }
        if let updateEmitterSettingsResult { return try updateEmitterSettingsResult.get() }
        return LocalTimeEmitterSettings(sharingEnabled: sharingEnabled)
    }

    func reset() {
        lock.withLock {
            reports = []
            snapshots = 0
            emitterUpdates = []
        }
    }
}

/// La persistance du store des fuseaux, en mémoire.
final class MemoryLocalTimeStatePersistence: LocalTimeStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [LocalTimeState] = []

    func load() -> [LocalTimeState] { lock.withLock { stored } }
    func save(_ states: [LocalTimeState]) { lock.withLock { stored = states } }
}
