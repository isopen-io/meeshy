import Foundation
import MeeshySDK
@testable import Meeshy

/// `MotionServiceProviding` en mémoire : chaque route rend ce qu'on lui a dit et compte ses appels.
final class MockMotionService: MotionServiceProviding, @unchecked Sendable {
    private let lock = NSLock()

    /// Joués dans l'ordre ; vide = `.recorded`.
    var reportResults: [MotionReportOutcome] = []
    var snapshotResult: Result<[MotionState], Error> = .success([])
    var emitterSettingsResult: Result<MotionEmitterSettings, Error> = .success(MotionEmitterSettings(sharingEnabled: true))
    /// `nil` = la coupure est rangée telle qu'envoyée.
    var updateEmitterSettingsResult: Result<MotionEmitterSettings, Error>?
    var personSettingsResult: Result<MotionPersonSettings, Error> = .success(MotionPersonSettings(userId: "peer", isShared: false, lockedByLevel: false))
    var updatePersonSettingsResult: Result<MotionPersonSettings, Error>?
    /// Joué PENDANT la lecture de la coupure globale, avant sa réponse : ce qui est déjà parti pendant qu'elle est en vol.
    var emitterSettingsHook: (@Sendable () async -> Void)?

    private var reports: [MotionReport] = []
    private var emitterUpdates: [Bool] = []
    private var emitterReads = 0
    private var personReads = 0
    private var personUpdates: [Bool] = []

    var reportCalls: [MotionReport] { lock.withLock { reports } }
    var updateEmitterSettingsCalls: [Bool] { lock.withLock { emitterUpdates } }
    var emitterSettingsCallCount: Int { lock.withLock { emitterReads } }
    var personSettingsCallCount: Int { lock.withLock { personReads } }
    var updatePersonSettingsCalls: [Bool] { lock.withLock { personUpdates } }

    func report(_ report: MotionReport) async -> MotionReportOutcome {
        lock.withLock {
            reports.append(report)
            return reportResults.isEmpty ? .recorded : reportResults.removeFirst()
        }
    }

    func snapshot() async throws -> [MotionState] { try snapshotResult.get() }

    func emitterSettings() async throws -> MotionEmitterSettings {
        let result = lock.withLock {
            emitterReads += 1
            return emitterSettingsResult
        }
        if let emitterSettingsHook { await emitterSettingsHook() }
        return try result.get()
    }

    func updateEmitterSettings(sharingEnabled: Bool) async throws -> MotionEmitterSettings {
        lock.withLock { emitterUpdates.append(sharingEnabled) }
        if let updateEmitterSettingsResult { return try updateEmitterSettingsResult.get() }
        return MotionEmitterSettings(sharingEnabled: sharingEnabled)
    }

    func personSettings(userId: String) async throws -> MotionPersonSettings {
        lock.withLock { personReads += 1 }
        return try personSettingsResult.get()
    }

    func updatePersonSettings(userId: String, isShared: Bool) async throws -> MotionPersonSettings {
        lock.withLock { personUpdates.append(isShared) }
        if let updatePersonSettingsResult { return try updatePersonSettingsResult.get() }
        return MotionPersonSettings(userId: userId, isShared: isShared, lockedByLevel: false)
    }
}

/// La persistance du store du mode de déplacement, en mémoire.
final class MemoryMotionStatePersistence: MotionStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [MotionState] = []

    var saved: [MotionState] { lock.withLock { stored } }
    func load() -> [MotionState] { lock.withLock { stored } }
    func save(_ states: [MotionState]) { lock.withLock { stored = states } }
}

/// Le relevé des Sangs ouverts, en mémoire : ce qui serait au repos.
@MainActor
final class MemoryMotionOpenedPeers: MotionOpenedPeersStoring {
    private(set) var stored: Set<String>

    nonisolated deinit {}

    init(_ peers: Set<String> = []) { stored = peers }

    func load() -> Set<String> { stored }
    func save(_ peers: Set<String>) { stored = peers }
}

/// La source de l'activité de l'appareil, simulée : le témoin dit ce que l'appareil lit.
@MainActor
final class FakeDeviceMotionSource: DeviceMotionSourcing {
    private(set) var isListening = false
    private(set) var beginCount = 0
    private var onReading: (@MainActor (MotionReading) -> Void)?

    nonisolated deinit {}

    func begin(_ onReading: @escaping @MainActor (MotionReading) -> Void) {
        beginCount += 1
        isListening = true
        self.onReading = onReading
    }

    func end() {
        isListening = false
        onReading = nil
    }

    func emit(_ reading: MotionReading) {
        onReading?(reading)
    }
}
