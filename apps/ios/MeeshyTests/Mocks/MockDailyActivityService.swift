import Foundation
import MeeshySDK
@testable import Meeshy

/// `DailyActivityServiceProviding` en mémoire : chaque route rend ce qu'on lui a dit et compte ses appels.
final class MockDailyActivityService: DailyActivityServiceProviding, @unchecked Sendable {
    private let lock = NSLock()

    var reportResults: [DailyActivityReportOutcome] = []
    var consentSettingsResult: Result<DailyActivityConsentSettings, Error> = .success(
        DailyActivityConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: "2026-12-04")
    )
    var updateConsentResults: [DailyActivityConsentOutcome] = []
    var snapshotResult: Result<[DailyActivityState], Error> = .success([])
    var personSettingsResult: Result<DailyActivityPersonSettings, Error> = .success(
        DailyActivityPersonSettings(userId: "peer", isShared: true)
    )
    var updatePersonSettingsResult: Result<DailyActivityPersonSettings, Error>?

    private var reports: [DailyActivityReport] = []
    private var consentReads = 0
    private var snapshots = 0
    private var consentUpdates: [DailyActivityConsentUpdate] = []
    private var personUpdates: [Bool] = []

    var reportCalls: [DailyActivityReport] { lock.withLock { reports } }
    var consentSettingsCount: Int { lock.withLock { consentReads } }
    var snapshotCount: Int { lock.withLock { snapshots } }
    var updateConsentCalls: [DailyActivityConsentUpdate] { lock.withLock { consentUpdates } }
    var updatePersonSettingsCalls: [Bool] { lock.withLock { personUpdates } }

    func report(_ report: DailyActivityReport) async -> DailyActivityReportOutcome {
        lock.withLock {
            reports.append(report)
            guard reportResults.isEmpty else { return reportResults.removeFirst() }
            return .accepted(DailyActivityReportAck(recorded: true, steps: report.steps, distanceMeters: report.distanceMeters))
        }
    }

    func consentSettings() async throws -> DailyActivityConsentSettings {
        let result = lock.withLock {
            consentReads += 1
            return consentSettingsResult
        }
        return try result.get()
    }

    func updateConsent(_ update: DailyActivityConsentUpdate) async -> DailyActivityConsentOutcome {
        lock.withLock {
            consentUpdates.append(update)
            guard updateConsentResults.isEmpty else { return updateConsentResults.removeFirst() }
            let version = update.version
            return .saved(DailyActivityConsentSettings(consentedAt: version == nil ? nil : Date(), consentVersion: version,
                                                       currentVersion: "2026-12-04"))
        }
    }

    func snapshot() async throws -> [DailyActivityState] {
        let result = lock.withLock {
            snapshots += 1
            return snapshotResult
        }
        return try result.get()
    }

    func personSettings(userId: String) async throws -> DailyActivityPersonSettings {
        try lock.withLock { personSettingsResult }.get()
    }

    func updatePersonSettings(userId: String, isShared: Bool) async throws -> DailyActivityPersonSettings {
        let stub = lock.withLock {
            personUpdates.append(isShared)
            return updatePersonSettingsResult
        }
        if let stub { return try stub.get() }
        return DailyActivityPersonSettings(userId: userId, isShared: isShared)
    }
}

/// Le podomètre de l'appareil, simulé : l'autorisation et la lecture se règlent, les demandes se comptent.
@MainActor
final class MockDailyActivityPedometer: DailyActivityPedometerSourcing {
    var isAuthorized: Bool
    /// L'autorisation qu'une demande accorde (la réponse de la personne à la fenêtre système).
    var grantsOnRequest: Bool
    var readingResult: DailyActivityReading?
    private(set) var requestCount = 0
    private(set) var readings: [(start: Date, end: Date)] = []

    nonisolated deinit {}

    init(isAuthorized: Bool = true, grantsOnRequest: Bool = true,
         readingResult: DailyActivityReading? = DailyActivityReading(steps: 6_432, distanceMeters: 4_210)) {
        self.isAuthorized = isAuthorized
        self.grantsOnRequest = grantsOnRequest
        self.readingResult = readingResult
    }

    func requestAuthorization() async {
        requestCount += 1
        if grantsOnRequest { isAuthorized = true }
    }

    func reading(from start: Date, to end: Date) async -> DailyActivityReading? {
        readings.append((start, end))
        guard isAuthorized else { return nil }
        return readingResult
    }
}

/// La persistance des pas des Sangs, en mémoire.
final class MemoryDailyActivityStatePersistence: DailyActivityStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [DailyActivityState]

    init(_ stored: [DailyActivityState] = []) {
        self.stored = stored
    }

    var saved: [DailyActivityState] { lock.withLock { stored } }

    func load() -> [DailyActivityState] { lock.withLock { stored } }

    func save(_ states: [DailyActivityState]) { lock.withLock { stored = states } }
}
