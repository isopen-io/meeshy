import CryptoKit
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22449 — le Kernel tient sa promesse : quitter révoque la session serveur,
/// l'arrière-plan efface les clés SUR-LE-CHAMP, et chaque appel passe par le
/// client et le service injectés.
@MainActor
final class KernelVaultModelTests: XCTestCase {

    // MARK: - Ouverture et sortie

    func test_leave_afterOpening_forgetsKeysAtOnce_andRevokesTheServerSession() async throws {
        let (model, service, _) = try await openedModel()

        let revocation = model.leave()

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        await revocation.value
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_reopenAfterLeave_asksForTheCodeAgain() async throws {
        let (model, _, _) = try await openedModel()

        await model.leave().value
        await model.refresh()

        guard case .locked = model.phase else { return XCTFail("après la sortie, le Kernel redemande son code ; reçu \(model.phase)") }
    }

    func test_background_forgetsKeysBeforeAnyTaskRuns_andRevokes() async throws {
        let (model, service, _) = try await openedModel()

        let revocation = model.scenePhaseChanged(.background)

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        await revocation?.value
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_background_duringAnUnlockInFlight_neverOpensTheKernel_andRevokesTheLateSession() async throws {
        let (model, service) = try unopenedModel()
        await service.holdUnlockFinish()

        let unlocking = Task { await model.unlock(code: "code-du-kernel-1") }
        await service.untilUnlockFinishWaits()
        await model.scenePhaseChanged(.background)?.value
        await service.releaseUnlockFinish()
        _ = await unlocking.value

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_leave_duringAnUnlockInFlight_revokesTheLateSession() async throws {
        let (model, service) = try unopenedModel()
        await service.holdUnlockFinish()

        let unlocking = Task { await model.unlock(code: "code-du-kernel-1") }
        await service.untilUnlockFinishWaits()
        await model.leave().value
        await service.releaseUnlockFinish()
        _ = await unlocking.value

        XCTAssertFalse(model.isOpen)
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_leave_revokesUnderABackgroundTask_endedOnceTheRequestIsDone() async throws {
        let scheduler = RecordingBackgroundTasks()
        let (model, service, _) = try await openedModel(backgroundTasks: scheduler)

        let revocation = model.leave()

        XCTAssertEqual(scheduler.begun, ["kernel.lock"])
        await revocation.value
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
        XCTAssertEqual(scheduler.ended.count, 1)
    }

    func test_inactive_keepsTheKernelOpen() async throws {
        let (model, _, _) = try await openedModel()

        XCTAssertNil(model.scenePhaseChanged(.inactive))

        XCTAssertTrue(model.isOpen)
    }

    // MARK: - Réglages

    func test_changeVaultCode_registersWithTheInjectedClient() async throws {
        let (model, service, opaque) = try await openedModel()

        let changed = await model.changeVaultCode(to: "nouveau-code-7")

        XCTAssertTrue(changed)
        let registrations = await opaque.registrations
        XCTAssertEqual(registrations, ["nouveau-code-7"])
        let targets = await service.codeTargets
        XCTAssertEqual(targets, ["VAULT"])
    }

    // MARK: - Éléments

    func test_delete_dropsOnlyTheDeletedThumbnail() async throws {
        let thumbnails = KernelThumbnailCache()
        let (model, _, _) = try await openedModel(thumbnails: thumbnails)
        let image = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).image { _ in }
        thumbnails.store(image, for: "kept")
        thumbnails.store(image, for: "gone")

        await model.delete(try Self.entry(id: "gone"))

        XCTAssertNotNil(thumbnails.image(for: "kept"))
        XCTAssertNil(thumbnails.image(for: "gone"))
    }

    // MARK: - Compteur (N9, L2)

    func test_categoryCode_showsTheVaultCounter() async throws {
        let model = KernelVaultModel(service: MockKernelService(status: try Self.status(failures: 4, before: 1)), opaque: MockKernelOpaque())
        await model.refresh()

        XCTAssertEqual(model.lockInfo.failures, 4)
        XCTAssertEqual(model.lockInfo.attemptsBeforeNextConsequence, 1)
    }

    // MARK: - Pause (N4)

    func test_phase_whenThePauseIsOver_isLockedAgain() throws {
        let status = try Self.status(failures: 3, before: 2, lockedUntil: "2026-12-07T10:00:00.000Z")
        let after = ISO8601DateFormatter().date(from: "2026-12-07T10:00:01Z")!

        guard case .locked = KernelVaultModel.phase(for: status, isOpen: false, now: after) else {
            return XCTFail("la pause finie rend le pavé")
        }
    }

    func test_phase_duringThePause_isPaused() throws {
        let status = try Self.status(failures: 3, before: 2, lockedUntil: "2026-12-07T10:00:00.000Z")
        let before = ISO8601DateFormatter().date(from: "2026-12-07T09:59:59Z")!

        guard case .pausedUntil = KernelVaultModel.phase(for: status, isOpen: false, now: before) else {
            return XCTFail("pendant la pause, le pavé reste fermé")
        }
    }

    // MARK: - Fabrique

    private func unopenedModel() throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try Self.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try Self.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    private func openedModel(thumbnails: KernelThumbnailCache = KernelThumbnailCache(),
                             backgroundTasks: any BackgroundTaskScheduling = RecordingBackgroundTasks()) async throws
        -> (KernelVaultModel, MockKernelService, MockKernelOpaque) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let mk = KernelCrypto.randomKey()
        let grant = try Self.grant(exportKey: exportKey, masterKey: mk)
        let service = MockKernelService(status: try Self.status(failures: 0, before: 3), grant: grant)
        let opaque = MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel())
        let model = KernelVaultModel(service: service, opaque: opaque, thumbnails: thumbnails, backgroundTasks: backgroundTasks)
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isOpen)
        return (model, service, opaque)
    }

    private static let decoder = MeeshyCoders.decoder(.api)

    static func status(failures: Int, before: Int, lockedUntil: String? = nil) throws -> KernelStatus {
        let until = lockedUntil.map { "\"lockedUntil\":\"\($0)\"," } ?? ""
        let json = """
        {"state":"ACTIVE","ready":true,\(until)"consecutiveFailures":\(failures),"attemptsBeforeNextConsequence":\(before),
         "nextConsequence":"pause","nextPauseMs":3600000,"nextFailureDestroys":false,
         "categories":[{"category":"IMAGE","mode":"INHERITED","itemCount":2},{"category":"VIDEO","mode":"INHERITED","itemCount":0},
                       {"category":"DOCUMENT","mode":"INHERITED","itemCount":0},{"category":"AUDIO","mode":"INHERITED","itemCount":0}]}
        """
        return try decoder.decode(KernelStatus.self, from: Data(json.utf8))
    }

    static func grant(exportKey: Data, masterKey: SymmetricKey) throws -> KernelSessionGrant {
        let wrappedMk = try KernelCrypto.wrapMasterKey(masterKey, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
        let categories = try KernelCategory.allCases.map { category in
            let wrapped = try KernelCrypto.wrapCategoryKey(KernelCrypto.randomKey(), with: masterKey, category: category.rawValue)
            return "{\"category\":\"\(category.rawValue)\",\"mode\":\"INHERITED\",\"wrappedKey\":\"\(wrapped)\"}"
        }
        let json = """
        {"sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"VAULT",
         "wrappedMasterKey":"\(wrappedMk)","categories":[\(categories.joined(separator: ","))]}
        """
        return try decoder.decode(KernelSessionGrant.self, from: Data(json.utf8))
    }

    static func entry(id: String) throws -> KernelEntry {
        let json = """
        {"id":"\(id)","clientItemId":"c-\(id)","category":"IMAGE","cipherSize":64,"partCount":1,
         "encryptedManifest":"x","wrappedDek":"y","createdAt":"2026-12-07T10:00:00.000Z"}
        """
        let row = try decoder.decode(KernelItemRow.self, from: Data(json.utf8))
        return KernelEntry(id: id, row: row, manifest: KernelManifest(name: "\(id).jpg", mimeType: "image/jpeg", plainSize: 10))
    }
}

// MARK: - Doublures

@MainActor
final class RecordingBackgroundTasks: BackgroundTaskScheduling {
    nonisolated deinit {}
    private(set) var begun: [String] = []
    private(set) var ended: [UIBackgroundTaskIdentifier] = []

    func beginTask(name: String, expirationHandler: (@Sendable () -> Void)?) -> UIBackgroundTaskIdentifier {
        begun.append(name)
        return UIBackgroundTaskIdentifier(rawValue: begun.count)
    }

    func endTask(_ identifier: UIBackgroundTaskIdentifier) { ended.append(identifier) }
}

actor MockKernelOpaque: KernelOpaqueClient {
    private let exportKey: String
    private(set) var registrations: [String] = []

    init(exportKey: String = Data(repeating: 1, count: 64).base64URLEncodedKernel()) {
        self.exportKey = exportKey
    }

    func startRegistration(code: String) async throws -> (state: String, request: String) {
        registrations.append(code)
        return ("reg-state", "reg-request")
    }

    func finishRegistration(code: String, state: String, response: String) async throws -> (record: String, exportKey: String) {
        ("record", exportKey)
    }

    func startLogin(code: String) async throws -> (state: String, request: String) {
        ("login-state", "login-request")
    }

    func finishLogin(code: String, state: String, response: String) async throws -> (finishRequest: String, exportKey: String)? {
        ("finish", exportKey)
    }
}

actor MockKernelService: KernelServiceProviding {
    private var currentStatus: KernelStatus
    private let grant: KernelSessionGrant?
    private(set) var lockedSessions: [String] = []
    private(set) var codeTargets: [String] = []
    private(set) var deleted: [String] = []

    init(status: KernelStatus, grant: KernelSessionGrant? = nil) {
        self.currentStatus = status
        self.grant = grant
    }

    func status() async throws -> KernelStatus { currentStatus }
    func setupStart(registrationRequest: String) async throws -> String { "reg-response" }
    func setupFinish(registrationRecord: String, wrappedMasterKey: String, categories: [KernelService.WrappedCategory]) async throws -> KernelSessionGrant {
        guard let grant else { throw KernelServiceError.server(status: 500) }
        return grant
    }
    func unlockStart(target: String, startLoginRequest: String, session: String?) async throws -> KernelService.UnlockStarted {
        try MeeshyCoders.decoder(.api).decode(KernelService.UnlockStarted.self, from: Data("""
        {"loginId":"login-1","loginResponse":"resp","expiresAt":"2099-01-01T00:00:00.000Z"}
        """.utf8))
    }
    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?) async throws -> KernelSessionGrant {
        if holdsUnlock {
            await withCheckedContinuation { continuation in
                unlockGate = continuation
                unlockWaiters.forEach { $0.resume() }
                unlockWaiters = []
            }
        }
        guard let grant else { throw KernelServiceError.server(status: 500) }
        return grant
    }

    private var holdsUnlock = false
    private var unlockGate: CheckedContinuation<Void, Never>?
    private var unlockWaiters: [CheckedContinuation<Void, Never>] = []

    /// `unlockFinish` attendra `releaseUnlockFinish()` : le code est saisi, la réponse n'est pas encore là.
    func holdUnlockFinish() { holdsUnlock = true }

    func untilUnlockFinishWaits() async {
        guard unlockGate == nil else { return }
        await withCheckedContinuation { unlockWaiters.append($0) }
    }

    func releaseUnlockFinish() {
        holdsUnlock = false
        unlockGate?.resume()
        unlockGate = nil
    }
    func unlockAbort(loginId: String) async -> KernelServiceError { .server(status: 200) }
    func lock(session: String) async { lockedSessions.append(session) }
    func codeStart(target: String, registrationRequest: String, session: String) async throws -> String {
        codeTargets.append(target)
        return "reg-response"
    }
    func codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String) async throws -> KernelStatus {
        currentStatus
    }
    func createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String,
                    cipherSize: Int, partCount: Int, session: String) async throws -> String { "item-1" }
    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) async throws {}
    func commitItem(itemId: String, session: String) async throws {}
    func items(category: KernelCategory, cursor: String?, session: String) async throws -> KernelService.ItemPage {
        KernelService.ItemPage(items: [], nextCursor: nil)
    }
    func downloadPart(itemId: String, index: Int, session: String) async throws -> Data { Data() }
    func deleteItem(itemId: String, session: String) async throws { deleted.append(itemId) }
    func attempts(session: String) async throws -> [KernelAttemptRow] { [] }
    func destroy(accountPassword: String) async throws {}
}
