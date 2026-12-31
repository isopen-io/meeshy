import Foundation
import MeeshySDK
@testable import Meeshy

/// `SleepServiceProviding` en mémoire : chaque route rend ce qu'on lui a dit et compte ses appels.
final class MockSleepService: SleepServiceProviding, @unchecked Sendable {
    private let lock = NSLock()

    /// Joués dans l'ordre ; vide = `.recorded`.
    var reportResults: [SleepReportOutcome] = []
    var snapshotResult: Result<[SleepState], Error> = .success([])
    var consentSettingsResult: Result<SleepConsentSettings, Error> = .success(MockSleepService.unconsented)
    /// `nil` = l'accord est rangé tel qu'envoyé.
    var updateConsentResult: SleepConsentOutcome?
    var personSettingsResult: Result<SleepPersonSettings, Error> = .success(SleepPersonSettings(userId: "peer", isShared: false))
    var updatePersonSettingsResult: Result<SleepPersonSettings, Error>?
    /// Joué PENDANT le changement d'accord, avant sa réponse : ce que montre l'écran pendant que l'envoi est en vol.
    var updateConsentHook: (@MainActor @Sendable () -> Void)?
    /// Joué PENDANT la lecture de l'accord, avant sa réponse : ce qui est déjà parti pendant qu'elle est en vol.
    var consentSettingsHook: (@Sendable () async -> Void)?

    static let version = "2026-11-19"
    static let unconsented = SleepConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: version)
    static let consented = SleepConsentSettings(consentedAt: Date(timeIntervalSince1970: 1_800_000_000),
                                                consentVersion: version, currentVersion: version)

    private var reports: [SleepReport] = []
    private var consentUpdates: [SleepConsentUpdate] = []
    private var consentReads = 0
    private var personReads = 0
    private var personUpdates: [Bool] = []

    var reportCalls: [SleepReport] { lock.withLock { reports } }
    var updateConsentCalls: [SleepConsentUpdate] { lock.withLock { consentUpdates } }
    var consentSettingsCallCount: Int { lock.withLock { consentReads } }
    var personSettingsCallCount: Int { lock.withLock { personReads } }
    var updatePersonSettingsCalls: [Bool] { lock.withLock { personUpdates } }

    func report(_ report: SleepReport) async -> SleepReportOutcome {
        lock.withLock {
            reports.append(report)
            return reportResults.isEmpty ? .recorded : reportResults.removeFirst()
        }
    }

    func snapshot() async throws -> [SleepState] { try snapshotResult.get() }

    func consentSettings() async throws -> SleepConsentSettings {
        let result = lock.withLock {
            consentReads += 1
            return consentSettingsResult
        }
        if let consentSettingsHook { await consentSettingsHook() }
        return try result.get()
    }

    func updateConsent(_ update: SleepConsentUpdate) async -> SleepConsentOutcome {
        lock.withLock { consentUpdates.append(update) }
        if let updateConsentHook { await updateConsentHook() }
        if let updateConsentResult { return updateConsentResult }
        return .saved(update.version == nil ? Self.unconsented : Self.consented)
    }

    func personSettings(userId: String) async throws -> SleepPersonSettings {
        lock.withLock { personReads += 1 }
        return try personSettingsResult.get()
    }

    func updatePersonSettings(userId: String, isShared: Bool) async throws -> SleepPersonSettings {
        lock.withLock { personUpdates.append(isShared) }
        if let updatePersonSettingsResult { return try updatePersonSettingsResult.get() }
        return SleepPersonSettings(userId: userId, isShared: isShared)
    }
}

/// La persistance du store du sommeil, en mémoire.
final class MemorySleepStatePersistence: SleepStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [SleepState] = []

    var saved: [SleepState] { lock.withLock { stored } }
    func load() -> [SleepState] { lock.withLock { stored } }
    func save(_ states: [SleepState]) { lock.withLock { stored = states } }
}

/// Le journal de l'appareil, en mémoire : ce qui serait au repos.
@MainActor
final class MemorySleepJournal: SleepJournalStoring {
    private(set) var stored: SleepSignalJournal

    nonisolated deinit {}

    init(_ journal: SleepSignalJournal = .empty) { stored = journal }

    func load() -> SleepSignalJournal { stored }
    func save(_ journal: SleepSignalJournal) { stored = journal }
}
