import Foundation
import MeeshySDK
@testable import Meeshy

/// `CallAvailabilityServiceProviding` en mémoire : chaque route rend ce qu'on lui a dit et compte ses appels.
final class MockCallAvailabilityService: CallAvailabilityServiceProviding, @unchecked Sendable {
    private let lock = NSLock()

    var setResults: [CallAvailabilitySetOutcome] = []
    var clearResults: [CallAvailabilityClearOutcome] = []
    var mineResult: Result<CallAvailabilityWindow?, Error> = .success(nil)
    var snapshotResult: Result<[CallAvailabilityState], Error> = .success([])
    var personSettingsResult: Result<CallAvailabilityPersonSettings, Error> = .success(CallAvailabilityPersonSettings(userId: "peer", isShared: true))
    var updatePersonSettingsResults: [Result<CallAvailabilityPersonSettings, Error>] = []
    /// La fenêtre que porte l'accusé d'une pose acceptée par défaut.
    var acknowledgedWindow = CallAvailabilityWindow(since: Date(timeIntervalSince1970: 1_800_000_000),
                                                    until: Date(timeIntervalSince1970: 1_800_003_600))

    private var sets: [(CallAvailabilityDuration, String)] = []
    private var clears = 0
    private var mines = 0
    private var snapshots = 0
    private var personUpdates: [Bool] = []

    var setCalls: [CallAvailabilityDuration] { lock.withLock { sets.map(\.0) } }
    var setZones: [String] { lock.withLock { sets.map(\.1) } }
    var clearCount: Int { lock.withLock { clears } }
    var mineCount: Int { lock.withLock { mines } }
    var snapshotCount: Int { lock.withLock { snapshots } }
    var updatePersonSettingsCalls: [Bool] { lock.withLock { personUpdates } }

    func set(_ duration: CallAvailabilityDuration, timezone: String) async -> CallAvailabilitySetOutcome {
        lock.withLock {
            sets.append((duration, timezone))
            guard setResults.isEmpty else { return setResults.removeFirst() }
            return .set(CallAvailabilitySetAck(recorded: true, since: acknowledgedWindow.since,
                                               until: acknowledgedWindow.until, servedCount: 2))
        }
    }

    func clear() async -> CallAvailabilityClearOutcome {
        lock.withLock {
            clears += 1
            return clearResults.isEmpty ? .cleared(true) : clearResults.removeFirst()
        }
    }

    func mine() async throws -> CallAvailabilityWindow? {
        let result = lock.withLock {
            mines += 1
            return mineResult
        }
        return try result.get()
    }

    func snapshot() async throws -> [CallAvailabilityState] {
        let result = lock.withLock {
            snapshots += 1
            return snapshotResult
        }
        return try result.get()
    }

    func personSettings(userId: String) async throws -> CallAvailabilityPersonSettings {
        try lock.withLock { personSettingsResult }.get()
    }

    func updatePersonSettings(userId: String, isShared: Bool) async throws -> CallAvailabilityPersonSettings {
        let stub: Result<CallAvailabilityPersonSettings, Error>? = lock.withLock {
            personUpdates.append(isShared)
            return updatePersonSettingsResults.isEmpty ? nil : updatePersonSettingsResults.removeFirst()
        }
        if let stub { return try stub.get() }
        return CallAvailabilityPersonSettings(userId: userId, isShared: isShared)
    }
}

/// La persistance des statuts des Amis, en mémoire.
final class MemoryCallAvailabilityStatePersistence: CallAvailabilityStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [CallAvailabilityState]

    init(_ stored: [CallAvailabilityState] = []) {
        self.stored = stored
    }

    var saved: [CallAvailabilityState] { lock.withLock { stored } }

    func load() -> [CallAvailabilityState] { lock.withLock { stored } }

    func save(_ states: [CallAvailabilityState]) {
        lock.withLock { stored = states }
    }
}
