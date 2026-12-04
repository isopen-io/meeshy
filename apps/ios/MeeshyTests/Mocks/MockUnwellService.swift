import Foundation
import MeeshySDK
@testable import Meeshy

/// `UnwellServiceProviding` en mémoire : chaque route rend ce qu'on lui a dit et compte ses appels.
final class MockUnwellService: UnwellServiceProviding, @unchecked Sendable {
    private let lock = NSLock()

    var declareResults: [UnwellDeclareOutcome] = []
    var clearResults: [UnwellClearOutcome] = []
    var consentSettingsResult: Result<UnwellConsentSettings, Error> = .success(
        UnwellConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: "2026-12-01")
    )
    var updateConsentResults: [UnwellConsentOutcome] = []
    var snapshotResult: Result<[UnwellState], Error> = .success([])
    var personSettingsResult: Result<UnwellPersonSettings, Error> = .success(UnwellPersonSettings(userId: "peer", isShared: true))
    var updatePersonSettingsResult: Result<UnwellPersonSettings, Error>?
    /// L'instant que porte l'accusé d'une déclaration acceptée par défaut.
    var acknowledgedSince = Date(timeIntervalSince1970: 1_800_000_000)

    private var declares = 0
    private var clears = 0
    private var snapshots = 0
    private var consentUpdates: [UnwellConsentUpdate] = []
    private var personUpdates: [Bool] = []

    var declareCount: Int { lock.withLock { declares } }
    var clearCount: Int { lock.withLock { clears } }
    var snapshotCount: Int { lock.withLock { snapshots } }
    var updateConsentCalls: [UnwellConsentUpdate] { lock.withLock { consentUpdates } }
    var updatePersonSettingsCalls: [Bool] { lock.withLock { personUpdates } }

    func declare() async -> UnwellDeclareOutcome {
        lock.withLock {
            declares += 1
            guard declareResults.isEmpty else { return declareResults.removeFirst() }
            return .declared(UnwellDeclareAck(recorded: true, since: acknowledgedSince,
                                              expiresAt: acknowledgedSince.addingTimeInterval(UnwellContract.stateTtl), servedCount: 2))
        }
    }

    func clear() async -> UnwellClearOutcome {
        lock.withLock {
            clears += 1
            return clearResults.isEmpty ? .cleared(true) : clearResults.removeFirst()
        }
    }

    func consentSettings() async throws -> UnwellConsentSettings { try lock.withLock { consentSettingsResult }.get() }

    func updateConsent(_ update: UnwellConsentUpdate) async -> UnwellConsentOutcome {
        lock.withLock {
            consentUpdates.append(update)
            guard updateConsentResults.isEmpty else { return updateConsentResults.removeFirst() }
            let version = update.version
            return .saved(UnwellConsentSettings(consentedAt: version == nil ? nil : Date(), consentVersion: version, currentVersion: "2026-12-01"))
        }
    }

    func snapshot() async throws -> [UnwellState] {
        let result = lock.withLock {
            snapshots += 1
            return snapshotResult
        }
        return try result.get()
    }

    func personSettings(userId: String) async throws -> UnwellPersonSettings { try lock.withLock { personSettingsResult }.get() }

    func updatePersonSettings(userId: String, isShared: Bool) async throws -> UnwellPersonSettings {
        let stub = lock.withLock {
            personUpdates.append(isShared)
            return updatePersonSettingsResult
        }
        if let stub { return try stub.get() }
        return UnwellPersonSettings(userId: userId, isShared: isShared)
    }
}

/// La persistance de l'état des Sangs, en mémoire.
final class MemoryUnwellStatePersistence: UnwellStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [UnwellState]
    private var saves = 0

    init(_ stored: [UnwellState] = []) {
        self.stored = stored
    }

    var saved: [UnwellState] { lock.withLock { stored } }
    var saveCount: Int { lock.withLock { saves } }

    func load() -> [UnwellState] { lock.withLock { stored } }

    func save(_ states: [UnwellState]) {
        lock.withLock {
            saves += 1
            stored = states
        }
    }
}
