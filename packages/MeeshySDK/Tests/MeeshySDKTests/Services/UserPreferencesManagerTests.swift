import XCTest
import Combine
import GRDB
@testable import MeeshySDK

@MainActor
final class UserPreferencesManagerTests: XCTestCase {

    // UserPreferencesManager is a singleton with private init.
    // We test the public behavior that doesn't require network (local logic).
    // We use a dedicated UserDefaults suite to avoid polluting the shared defaults.

    private var manager: UserPreferencesManager!

    override func setUp() {
        super.setUp()
        manager = UserPreferencesManager.shared
        // La relecture gardée, l'écho attendu et la synchro en attente d'un témoin précédent ne survivent pas.
        manager.resetSession()
        manager.resetToDefaults()
        // Test-only cleanup: a previous test's `scheduleSyncToBackend` may
        // still be inside its 1s debounce when this test starts (no network
        // in this suite, so `resetToDefaults()` doesn't touch it). Without
        // this, `pendingCategories` from a prior test leaks into this one's
        // `shouldApplyRemote`/`applyRemote`-adjacent assertions.
        manager.pendingCategories.removeAll()
        // #6624 — `fetchFromBackend()` relit aussi `GET /me/consents` et
        // `GET /translation-display` : sans double, un témoin de relecture
        // appellerait le vrai réseau.
        manager.consentService = MockConsentService()
        manager.translationRulesAPI = MockAPIClient()
        manager.grantedConsents = []
    }

    override func tearDown() {
        // `service`/`isAuthenticatedOverride` are test-only injection seams
        // on the shared singleton — restore the production defaults so a
        // leaked stub never leaks into an unrelated test in this bundle.
        // Any `scheduleSyncToBackend` debounce `Task` still alive from this
        // test will find `isAuthenticatedOverride == nil` and fall back to
        // the real (false, in this test process) `AuthManager.shared
        // .isAuthenticated`, so it safely no-ops instead of mutating
        // whichever `OfflineQueue` pool is configured by the time it fires.
        manager.isAuthenticatedOverride = nil
        manager.service = PreferenceService.shared
        manager.consentService = ConsentService.shared
        manager.translationRulesAPI = APIClient.shared
        manager.grantedConsents = []
        super.tearDown()
    }

    // MARK: - Un changement plus récent garde sa protection

    /// A part au serveur ; B est posé pendant l'aller-retour. La fin de A levait
    /// la protection de la catégorie : une relecture du serveur écrasait B,
    /// qui partait ensuite sous sa forme écrasée.
    func test_sync_aNewerChangeDuringTheRoundTrip_keepsTheCategoryPending() async {
        manager.updateNotification { $0.soundEnabled = false }
        var posedNewerChange = false
        manager.isAuthenticatedOverride = { [manager] in
            if !posedNewerChange {
                posedNewerChange = true
                manager?.updateNotification { $0.vibrationEnabled = false }
            }
            return false
        }

        await manager.resumeOrphanedPendingSyncs([.notification])

        XCTAssertTrue(manager.pendingCategories.contains(.notification),
                      "B attend encore sa synchro : la catégorie reste protégée de la relecture du serveur")
    }

    // MARK: - resetToDefaults

    func test_resetToDefaults_restoresAllCategories() {
        manager.updatePrivacy { $0.showOnlineStatus = false }
        manager.updateAudio { $0.ttsEnabled = true }
        manager.updateDocument { $0.autoDownloadEnabled = true }

        manager.resetToDefaults()

        XCTAssertEqual(manager.privacy, PrivacyPreferences.defaults)
        XCTAssertEqual(manager.audio, AudioPreferences.defaults)
        XCTAssertEqual(manager.message, MessagePreferences.defaults)
        XCTAssertEqual(manager.notification, UserNotificationPreferences.defaults)
        XCTAssertEqual(manager.video, VideoPreferences.defaults)
        XCTAssertEqual(manager.document, DocumentPreferences.defaults)
        XCTAssertEqual(manager.application, ApplicationPreferences.defaults)
    }

    // MARK: - dndUtcOffsetMinutes (DND serveur tz-aware)

    /// Chaque écriture de préférences notification embarque l'offset UTC du
    /// device : le gateway évalue la fenêtre DND dans l'heure LOCALE de
    /// l'utilisateur (`isWithinDnd`, dndUtcOffsetMinutes). Sans ce stamp, les
    /// push des utilisateurs iOS hors UTC étaient (dé)bloqués aux mauvaises
    /// heures dès que l'app était fermée.
    func test_updateNotification_stampsDeviceUtcOffset() {
        manager.updateNotification { $0.newMessageEnabled = false }

        XCTAssertEqual(
            manager.notification.dndUtcOffsetMinutes,
            TimeZone.current.secondsFromGMT() / 60
        )
    }

    // MARK: - Miroir App Group (NSE)

    /// La NSE tourne dans un process séparé sans accès à
    /// `UserDefaults.standard` : chaque écriture des préférences notification
    /// doit être miroitée dans la suite App Group pour que le gating à la
    /// livraison (sons/badge/DND/types) fonctionne app tuée.
    func test_updateNotification_mirrorsToAppGroupForNSE() throws {
        let suite = UserDefaults(suiteName: UserPreferencesManager.appGroupSuiteName)
        suite?.removeObject(forKey: UserPreferencesManager.appGroupNotificationPrefsKey)

        manager.updateNotification { $0.soundEnabled = false }

        let data = try XCTUnwrap(
            suite?.data(forKey: UserPreferencesManager.appGroupNotificationPrefsKey),
            "le miroir App Group doit être écrit à chaque persist notification"
        )
        let mirrored = try JSONDecoder().decode(UserNotificationPreferences.self, from: data)
        XCTAssertFalse(mirrored.soundEnabled)
    }

    func test_resetSession_removesAppGroupMirror() {
        manager.updateNotification { $0.soundEnabled = false }

        manager.resetSession()

        XCTAssertNil(
            UserDefaults(suiteName: UserPreferencesManager.appGroupSuiteName)?
                .data(forKey: UserPreferencesManager.appGroupNotificationPrefsKey),
            "logout : un user B ne doit pas hériter du gating NSE du user A"
        )
    }

    // MARK: - resetSession (P1 — logout)

    /// Prouve que `resetSession()` purge à la fois les @Published en mémoire
    /// ET les clés UserDefaults — sans ça, un cold-start sous user B
    /// re-hydrate les préférences du user A depuis le disque. Câblée
    /// depuis `AuthManager.logout()`.
    func test_resetSession_clearsInMemoryAndWipesDisk() {
        manager.updateAudio { $0.ttsEnabled = true }
        manager.updateDocument { $0.autoDownloadEnabled = true }

        // précondition : les valeurs et les clés disque existent
        XCTAssertTrue(manager.audio.ttsEnabled, "precondition: audio.ttsEnabled should be true")
        XCTAssertNotNil(
            UserDefaults.standard.object(forKey: "meeshy_prefs_audio"),
            "precondition: audio prefs should be persisted on disk"
        )

        manager.resetSession()

        XCTAssertEqual(manager.audio, AudioPreferences.defaults)
        XCTAssertEqual(manager.document, DocumentPreferences.defaults)
        XCTAssertEqual(manager.privacy, PrivacyPreferences.defaults)
        XCTAssertNil(manager.lastSyncDate)
        XCTAssertFalse(manager.isSyncing)
        for category in PreferenceCategory.allCases {
            XCTAssertNil(
                UserDefaults.standard.object(forKey: "meeshy_prefs_" + category.rawValue),
                "disk key for \(category.rawValue) should be wiped"
            )
        }
        XCTAssertNil(UserDefaults.standard.object(forKey: "meeshy_prefs_last_sync"))
    }

    // MARK: - updatePrivacy

    func test_updatePrivacy_appliesTransform() {
        manager.updatePrivacy { $0.showOnlineStatus = false }
        XCTAssertFalse(manager.privacy.showOnlineStatus)
    }

    func test_updatePrivacy_noChange_doesNotPublish() {
        let initialPrivacy = manager.privacy
        manager.updatePrivacy { _ in }
        XCTAssertEqual(manager.privacy, initialPrivacy)
    }

    // MARK: - updateAudio

    func test_updateAudio_appliesTransform() {
        manager.updateAudio { $0.noiseSuppression = false }
        XCTAssertFalse(manager.audio.noiseSuppression)
    }

    // MARK: - updateMessage

    func test_updateMessage_appliesTransform() {
        manager.updateMessage { $0.linkPreviewEnabled = false }
        XCTAssertFalse(manager.message.linkPreviewEnabled)
    }

    /// D4 (#22886, #22911) — couper les réponses suggérées vaut à l'instant sur l'appareil, puis part au serveur.
    func test_updateMessage_suggestedRepliesOff_appliesAtOnceAndAwaitsSync() {
        manager.updateMessage { $0.suggestedRepliesEnabled = false }

        XCTAssertFalse(manager.message.suggestedRepliesEnabled)
        XCTAssertTrue(manager.pendingCategories.contains(.message), "l'écriture est locale d'abord, la synchro suit")
    }

    // MARK: - updateVideo

    func test_updateVideo_appliesTransform() {
        manager.updateVideo { $0.showSelfView = false }
        XCTAssertFalse(manager.video.showSelfView)
    }

    // MARK: - updateDocument

    func test_updateDocument_appliesTransform() {
        manager.updateDocument { $0.inlinePreviewEnabled = false }
        XCTAssertFalse(manager.document.inlinePreviewEnabled)
    }

    // MARK: - updateApplication

    func test_updateApplication_appliesTransform() {
        manager.updateApplication { $0.reducedMotion = true }
        XCTAssertTrue(manager.application.reducedMotion)
    }

    // MARK: - Voice Consent (#6624 — PUT /me/consents, jamais PATCH application)

    func test_voiceConsentGranted_defaultsToFalse() {
        XCTAssertFalse(manager.voiceConsentGranted)
        XCTAssertFalse(manager.voiceCloningConsentGranted)
    }

    func test_grantVoiceAutoTranslationConsent_grantsVoiceCloningThroughTheConsentRoute() async throws {
        let consents = MockConsentService()
        manager.consentService = consents

        try await manager.grantVoiceAutoTranslationConsent()

        XCTAssertEqual(consents.setConsentCalls, [.init(purpose: .voiceCloning, granted: true)])
        XCTAssertTrue(manager.voiceConsentGranted)
        XCTAssertTrue(manager.voiceCloningConsentGranted)
    }

    func test_grantVoiceAutoTranslationConsent_turnsOnTheAudioFeatures() async throws {
        try await manager.grantVoiceAutoTranslationConsent()

        XCTAssertTrue(manager.audio.transcriptionEnabled)
        XCTAssertTrue(manager.audio.audioTranslationEnabled)
        XCTAssertTrue(manager.audio.ttsEnabled)
        XCTAssertTrue(manager.audio.voiceProfileEnabled)
        XCTAssertTrue(manager.pendingCategories.contains(.audio))
    }

    func test_grantVoiceAutoTranslationConsent_writesNothingIntoApplicationPreferences() async throws {
        try await manager.grantVoiceAutoTranslationConsent()

        XCTAssertEqual(manager.application, .defaults)
        XCTAssertFalse(manager.pendingCategories.contains(.application))
    }

    func test_grantVoiceAutoTranslationConsent_whenConsentRouteFails_throwsAndClaimsNothing() async {
        let consents = MockConsentService()
        consents.setConsentError = MeeshyError.server(statusCode: 409, message: "CONSENT_POLICY_VERSION_MISMATCH")
        manager.consentService = consents

        do {
            try await manager.grantVoiceAutoTranslationConsent()
            XCTFail("un consentement refusé par la passerelle ne doit jamais passer pour enregistré")
        } catch {}

        XCTAssertFalse(manager.voiceConsentGranted)
        XCTAssertFalse(manager.voiceCloningConsentGranted)
        XCTAssertEqual(manager.audio, .defaults)
        XCTAssertTrue(manager.pendingCategories.isEmpty)
    }

    func test_grantVoiceAutoTranslationConsent_whenGatewayAnswersNotGranted_throws() async {
        let consents = RefusingConsentService()
        manager.consentService = consents

        do {
            try await manager.grantVoiceAutoTranslationConsent()
            XCTFail("une réponse `granted: false` n'accorde rien")
        } catch {
            XCTAssertEqual(error as? ConsentServiceError, .notGranted(.voiceCloning))
        }
        XCTAssertFalse(manager.voiceConsentGranted)
    }

    func test_fetchFromBackend_refreshesGrantedConsentsFromTheServer() async {
        let prefs = MockPreferenceService()
        prefs.allPreferencesResult = .defaults
        manager.service = prefs
        manager.isAuthenticatedOverride = { true }
        let consents = MockConsentService()
        consents.consentsResult = .success([
            Self.servedConsent(.dataProcessing, granted: true),
            Self.servedConsent(.voiceData, granted: true),
            Self.servedConsent(.voiceProfile, granted: true),
            Self.servedConsent(.voiceCloning, granted: false),
        ])
        manager.consentService = consents

        await manager.fetchFromBackend()

        XCTAssertTrue(manager.voiceConsentGranted)
        XCTAssertFalse(manager.voiceCloningConsentGranted)
    }

    func test_fetchFromBackend_whenServerRevokedTheConsent_forgetsTheLocalGrant() async throws {
        try await manager.grantVoiceAutoTranslationConsent()
        let prefs = MockPreferenceService()
        prefs.allPreferencesResult = .defaults
        manager.service = prefs
        manager.isAuthenticatedOverride = { true }
        let consents = MockConsentService()
        consents.consentsResult = .success([Self.servedConsent(.voiceProfile, granted: false)])
        manager.consentService = consents

        await manager.fetchFromBackend()

        XCTAssertFalse(manager.voiceConsentGranted)
    }

    func test_fetchFromBackend_whenConsentsReadFails_keepsTheKnownGrant() async throws {
        try await manager.grantVoiceAutoTranslationConsent()
        let prefs = MockPreferenceService()
        prefs.allPreferencesResult = .defaults
        manager.service = prefs
        manager.isAuthenticatedOverride = { true }
        let consents = MockConsentService()
        consents.consentsResult = .failure(MeeshyError.server(statusCode: 503, message: "indisponible"))
        manager.consentService = consents

        await manager.fetchFromBackend()

        XCTAssertTrue(manager.voiceConsentGranted)
    }

    func test_resetSession_forgetsTheGrantedConsents() async throws {
        try await manager.grantVoiceAutoTranslationConsent()

        manager.resetSession()

        XCTAssertFalse(manager.voiceConsentGranted)
        XCTAssertFalse(manager.voiceCloningConsentGranted)
    }

    private static func servedConsent(_ purpose: ConsentPurpose, granted: Bool) -> ConsentEntry {
        ConsentEntry(
            purpose: purpose.rawValue, granted: granted,
            grantedAt: granted ? "2026-09-15T10:00:00.000Z" : nil, policyVersion: ConsentPolicy.defaultVersion
        )
    }

    // MARK: - shouldApplyRemote (applyRemote server-wins race, P1)
    //
    // `applyRemote` itself is private and only reachable through
    // `fetchFromBackend()`, which hits the real (non-injectable)
    // `PreferenceService.shared` — so the merge DECISION is extracted to a
    // pure static function and tested directly (same "extract the pure
    // core" pattern as `StoryViewerView.rollingBackOptimisticComment`).

    func test_shouldApplyRemote_categoryNotPending_returnsTrue() {
        XCTAssertTrue(UserPreferencesManager.shouldApplyRemote(.privacy, pendingCategories: []))
    }

    func test_shouldApplyRemote_categoryPending_returnsFalse() {
        XCTAssertFalse(UserPreferencesManager.shouldApplyRemote(.privacy, pendingCategories: [.privacy]))
    }

    func test_shouldApplyRemote_otherCategoryPending_returnsTrue() {
        XCTAssertTrue(UserPreferencesManager.shouldApplyRemote(.privacy, pendingCategories: [.audio]))
    }

    // MARK: - pendingCategories wiring (scheduleSyncToBackend / syncCategoryToBackend)

    func test_updatePrivacy_marksCategoryPendingSynchronously() {
        manager.updatePrivacy { $0.showOnlineStatus = false }

        XCTAssertTrue(manager.pendingCategories.contains(.privacy), "scheduleSyncToBackend marks the category pending BEFORE the 1s debounce, synchronously")
    }

    func test_updateAudio_onlyMarksItsOwnCategoryPending() {
        manager.updateAudio { $0.noiseSuppression = false }

        XCTAssertTrue(manager.pendingCategories.contains(.audio))
        XCTAssertFalse(manager.pendingCategories.contains(.privacy))
    }

    func test_resetSession_clearsPendingCategories() {
        manager.updatePrivacy { $0.showOnlineStatus = false }
        XCTAssertFalse(manager.pendingCategories.isEmpty, "precondition: a pending category exists")

        manager.resetSession()

        XCTAssertTrue(manager.pendingCategories.isEmpty)
    }

    // MARK: - pendingCategories persistence (cross-kill stability)

    func test_updateNotification_persistsPendingCategoriesToUserDefaults() {
        manager.updateNotification { $0.notificationBadgeEnabled = false }
        XCTAssertTrue(manager.pendingCategories.contains(.notification), "precondition: notification pending")

        // Verify that pending categories are persisted to UserDefaults
        let savedArray = UserDefaults.standard.stringArray(forKey: "meeshy_prefs_pending_categories") ?? []
        XCTAssertTrue(savedArray.contains(PreferenceCategory.notification.rawValue), "pendingCategories should be persisted to UserDefaults so they survive a relaunch")
    }

    func test_updatePrivacy_persistsPendingCategoriesToUserDefaults() {
        manager.updatePrivacy { $0.showOnlineStatus = false }
        XCTAssertTrue(manager.pendingCategories.contains(.privacy), "precondition: privacy pending")

        let savedArray = UserDefaults.standard.stringArray(forKey: "meeshy_prefs_pending_categories") ?? []
        XCTAssertTrue(savedArray.contains(PreferenceCategory.privacy.rawValue))
    }

    func test_syncCategoryToBackend_clearsPendingCategoriesFromUserDefaults() async {
        manager.updatePrivacy { $0.showOnlineStatus = false }
        // Debounce is 1s, wait for it to fire
        try? await Task.sleep(nanoseconds: 1_200_000_000)

        let savedArray = UserDefaults.standard.stringArray(forKey: "meeshy_prefs_pending_categories") ?? []
        XCTAssertFalse(savedArray.contains(PreferenceCategory.privacy.rawValue), "pending categories should be cleared after sync completes (or fails)")
    }

    func test_resetSession_wipesPersistedPendingCategories() {
        manager.updatePrivacy { $0.showOnlineStatus = false }
        manager.resetSession()

        let savedArray = UserDefaults.standard.stringArray(forKey: "meeshy_prefs_pending_categories")
        XCTAssertNil(savedArray, "pendingCategories key should be wiped on logout")
    }

    // MARK: - fetchFromBackend / applyRemote integration (cold-boot reconciliation)
    //
    // `UserPreferencesManager` is a singleton with a private `init()`, so a
    // real relaunch cannot be simulated by constructing a fresh instance.
    // Instead we drive the EXACT reload path `init()` uses
    // (`UserPreferencesManager.loadPendingCategories()`) after manually
    // dropping the in-memory `pendingCategories`, which is what a process
    // kill does for real. `service` is swapped for a mock so
    // `fetchFromBackend()` never touches the network, and
    // `isAuthenticatedOverride` bypasses the real `AuthManager.shared`
    // singleton (see `tearDown` for why).

    func test_fetchFromBackend_afterSimulatedRelaunch_preservesNotYetConfirmedLocalChange() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }

        manager.updatePrivacy { $0.showOnlineStatus = false }
        XCTAssertTrue(manager.pendingCategories.contains(.privacy), "precondition: local change marked pending")

        // Simulate process kill + relaunch: in-memory state is dropped,
        // then re-hydrated from UserDefaults via the same path `init()` uses.
        manager.pendingCategories.removeAll()
        manager.pendingCategories = UserPreferencesManager.loadPendingCategories() ?? []
        XCTAssertTrue(manager.pendingCategories.contains(.privacy), "precondition: pending flag survives relaunch via persisted UserDefaults")

        // Stale server value predating the local change (defaults: true).
        mock.allPreferencesResult = .defaults

        await manager.fetchFromBackend()

        XCTAssertFalse(manager.privacy.showOnlineStatus, "cold-boot reconciliation must not clobber a not-yet-confirmed local change with a stale server value")
        XCTAssertEqual(mock.getAllPreferencesCallCount, 1, "precondition: fetchFromBackend actually called the (mocked) network")
    }

    func test_fetchFromBackend_categoryNotPending_appliesRemoteValue() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }

        var remote = UserPreferences.defaults
        remote.privacy.showOnlineStatus = false
        mock.allPreferencesResult = remote

        await manager.fetchFromBackend()

        XCTAssertFalse(manager.privacy.showOnlineStatus, "no local pending edit for .privacy — remote value applies normally")
    }

    // MARK: - resumeOrphanedPendingSyncs (gateway-delivery guarantee)
    //
    // Reproduces the reported symptom precisely: `scheduleSyncToBackend`'s
    // 1s debounce `Task` never had time to fire before the app was killed,
    // so the local value + the pending flag are durably persisted but
    // NOTHING has reached the outbox yet. `resumeOrphanedPendingSyncs` is
    // what `observeAuth()` calls on the next authenticated boot.

    func test_resumeOrphanedPendingSyncs_deliversMutation_forCategoryNeverEnqueued() async throws {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        await OfflineQueue.shared.configure(pool: pool)
        await OfflineQueue.shared.clearAll()

        manager.isAuthenticatedOverride = { true }

        // `updatePrivacy` marks `.privacy` pending synchronously and starts
        // the 1s debounce — deliberately NOT awaited here, simulating a kill
        // that happens before it fires.
        manager.updatePrivacy { $0.showOnlineStatus = false }
        let countBeforeResume = try await pool.read { db in try OutboxRecord.fetchCount(db) }
        XCTAssertEqual(countBeforeResume, 0, "precondition: debounce hasn't fired yet, nothing enqueued")

        await manager.resumeOrphanedPendingSyncs([.privacy])

        let countAfterResume = try await pool.read { db in try OutboxRecord.fetchCount(db) }
        XCTAssertGreaterThanOrEqual(countAfterResume, 1, "an orphaned pending category must reach the outbox without waiting for the 1s debounce — this is the reported symptom: the PATCH never reaching the gateway")
        XCTAssertFalse(manager.pendingCategories.contains(.privacy), "a successfully-resumed sync clears the pending flag")
    }

    func test_resumeOrphanedPendingSyncs_notAuthenticated_leavesCategoryPending() async throws {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        await OfflineQueue.shared.configure(pool: pool)
        await OfflineQueue.shared.clearAll()

        manager.isAuthenticatedOverride = { false }
        manager.pendingCategories = [.privacy]

        await manager.resumeOrphanedPendingSyncs([.privacy])

        let count = try await pool.read { db in try OutboxRecord.fetchCount(db) }
        XCTAssertEqual(count, 0, "not authenticated yet — must not attempt delivery")
    }

    /// #6624 — le critère de fin de l'issue, lu sur le corps RÉELLEMENT mis en
    /// file : sur un appareil dont le bloc local porte encore les horodatages
    /// d'avant le correctif, accorder la traduction vocale puis changer de
    /// thème envoie `PATCH /me/preferences/application` sans aucune clé que la
    /// passerelle refuse.
    func test_grantVoiceAutoTranslationConsent_thenThemeChange_applicationBodyCarriesNoRefusedConsentKey() async throws {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        await OfflineQueue.shared.configure(pool: pool)
        await OfflineQueue.shared.clearAll()
        manager.isAuthenticatedOverride = { true }
        manager.updateApplication {
            $0.dataProcessingConsentAt = "2026-09-14T15:47:48.000Z"
            $0.voiceProfileConsentAt = "2026-09-14T15:47:48.000Z"
            $0.voiceCloningEnabledAt = "2026-09-14T15:47:48.000Z"
        }
        let consents = MockConsentService()
        manager.consentService = consents

        try await manager.grantVoiceAutoTranslationConsent()
        manager.updateApplication { $0.theme = .dark }
        await manager.resumeOrphanedPendingSyncs([.application])

        let records = try await pool.read { db in try OutboxRecord.fetchAll(db) }
        let payloads = try records.map { try JSONDecoder().decode(UpdateSettingsPayload.self, from: $0.payload) }
        let application = try XCTUnwrap(payloads.first { $0.category == PreferenceCategory.application.rawValue })
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: application.body) as? [String: Any])
        let refused: Set<String> = [
            "dataProcessingConsentAt", "voiceDataConsentAt", "voiceProfileConsentAt",
            "voiceCloningConsentAt", "voiceCloningEnabledAt",
        ]

        XCTAssertEqual(consents.setConsentCalls, [.init(purpose: .voiceCloning, granted: true)])
        XCTAssertEqual(body["theme"] as? String, "dark")
        XCTAssertTrue(Set(body.keys).isDisjoint(with: refused), "clés refusées dans le corps : \(Set(body.keys).intersection(refused).sorted())")
    }

    // MARK: - Un réglage refusé revient à ce que la passerelle sert (#26428)

    /// Le corps mis en file pour `application`, et l'identifiant sous lequel son issue se dira.
    private func queuedApplicationMutation(in pool: DatabaseQueue) async throws -> String {
        let records = try await pool.read { db in try OutboxRecord.fetchAll(db) }
        let payloads = try records.map { try JSONDecoder().decode(UpdateSettingsPayload.self, from: $0.payload) }
        return try XCTUnwrap(payloads.last { $0.category == PreferenceCategory.application.rawValue }).clientMutationId
    }

    private func chooseAutomaticTranslation(serving mock: MockPreferenceService) async throws -> String {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        await OfflineQueue.shared.configure(pool: pool)
        await OfflineQueue.shared.clearAll()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        manager.updateApplication { $0.translationDisplay = "translated" }
        await manager.resumeOrphanedPendingSyncs([.application])
        return try await queuedApplicationMutation(in: pool)
    }

    func test_sync_refusedForGood_returnsToWhatTheGatewayServes() async throws {
        let mock = MockPreferenceService()
        mock.allPreferencesResult = .defaults
        let cmid = try await chooseAutomaticTranslation(serving: mock)
        XCTAssertEqual(manager.application.translationDisplay, "translated")

        await OfflineQueue.shared.publishOutcome(.exhausted(cmid: cmid))
        for _ in 0..<200 where manager.application.translationDisplay != nil { try await Task.sleep(nanoseconds: 10_000_000) }

        XCTAssertNil(manager.application.translationDisplay)
    }

    /// Une lecture qui vient d'aboutir dispense les autres déclencheurs de relire, jamais un refus (#26646).
    func test_sync_refusedRightAfterAFullRead_rereadsOnlyItsCategory() async throws {
        let mock = MockPreferenceService()
        mock.allPreferencesResult = .defaults
        mock.namedPreferencesResult = .defaults
        let cmid = try await chooseAutomaticTranslation(serving: mock)
        manager.answeredAt[.preferences] = Date()

        await OfflineQueue.shared.publishOutcome(.exhausted(cmid: cmid))
        for _ in 0..<200 where manager.application.translationDisplay != nil { try await Task.sleep(nanoseconds: 10_000_000) }

        XCTAssertNil(manager.application.translationDisplay)
        XCTAssertEqual(mock.namedReads, [[.application]])
    }

    func test_sync_refusedForGood_keepsANewerChoice() async throws {
        let mock = MockPreferenceService()
        mock.allPreferencesResult = .defaults
        let cmid = try await chooseAutomaticTranslation(serving: mock)
        manager.updateApplication { $0.translationDisplay = "original" }

        await OfflineQueue.shared.publishOutcome(.exhausted(cmid: cmid))
        try await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(manager.application.translationDisplay, "original")
    }

    /// Le choix plus récent est déjà en file, donc plus « en attente d'envoi » : la passerelle sert encore l'ancien.
    func test_sync_refusedForGood_keepsANewerChoiceAlreadyQueued() async throws {
        let mock = MockPreferenceService()
        mock.allPreferencesResult = .defaults
        let cmid = try await chooseAutomaticTranslation(serving: mock)
        manager.updateApplication { $0.translationDisplay = "original" }
        await manager.resumeOrphanedPendingSyncs([.application])

        await OfflineQueue.shared.publishOutcome(.exhausted(cmid: cmid))
        try await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(manager.application.translationDisplay, "original")
    }

    // MARK: - namesUserLevelCategory (scope de la diffusion — décision pure)
    //
    // `user:preferences-updated` est une UNION de trois scopes sur un seul nom
    // d'événement. Ce prédicat est ce qui empêche la relecture des sept blocs
    // user-level de partir sur un scope qui ne la concerne pas.

    func test_namesUserLevelCategory_acceptsEverySevenServerCategories() {
        for category in PreferenceCategory.allCases {
            let event = UserPreferencesUpdatedEvent(userId: "u1", category: category.rawValue)
            XCTAssertTrue(
                UserPreferencesManager.namesUserLevelCategory(event),
                "les sept noms du gateway (preferences-broadcast.ts) doivent tous déclencher : \(category.rawValue)"
            )
        }
    }

    func test_namesUserLevelCategory_rejectsEventNamingAConversation() {
        let event = UserPreferencesUpdatedEvent(
            userId: "u1", category: PreferenceCategory.notification.rawValue, conversationId: "conv1"
        )

        XCTAssertFalse(
            UserPreferencesManager.namesUserLevelCategory(event),
            "un scope conversation ne doit JAMAIS coûter un GET /me/preferences complet, même quand son `category` porte par hasard un nom user-level"
        )
    }

    func test_namesUserLevelCategory_rejectsUnknownCategoryName() {
        for unknown in ["pin", "mute", "reaction", "conversation", ""] {
            let event = UserPreferencesUpdatedEvent(userId: "u1", category: unknown)
            XCTAssertFalse(
                UserPreferencesManager.namesUserLevelCategory(event),
                "une catégorie hors des sept noms gelés n'est pas une raison de relire : \(unknown)"
            )
        }
    }

    // MARK: - observeRemotePreferenceBroadcast (le troisième déclencheur)
    //
    // Le déclencheur VIF, à côté des deux déclencheurs de cycle de vie. Les
    // témoins ci-dessous poussent leur propre sujet dans le seam d'injection
    // plutôt que le publisher du socket partagé.

    func test_remoteBroadcast_categoryScope_refetchesAndAppliesRemoteValue() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        var remote = UserPreferences.defaults
        remote.notification.newMessageEnabled = false
        mock.allPreferencesResult = remote

        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())

        subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: "notification"))
        await Self.settleCoalescingWindow()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 1,
                       "une diffusion de scope catégorie relit — sans attendre un retour au premier plan")
        XCTAssertFalse(manager.notification.newMessageEnabled,
                       "et la valeur relue atteint le bloc en mémoire")
    }

    func test_remoteBroadcast_burstOfSevenCategories_collapsesIntoASingleRead() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.allPreferencesResult = .defaults

        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())

        // `DELETE /me/preferences` émet UNE FOIS PAR CATÉGORIE effacée : sans
        // regroupement, une remise à zéro globale coûte sept lectures.
        for category in PreferenceCategory.allCases {
            subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: category.rawValue))
        }
        await Self.settleCoalescingWindow()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 1,
                       "sept événements pour un geste ⇒ une seule relecture")
    }

    func test_remoteBroadcast_readsOnlyTheAnnouncedCategory_andLeavesTheOthersAlone() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        var held = UserPreferences.defaults
        held.audio.ttsEnabled.toggle()
        mock.allPreferencesResult = held
        await manager.fetchFromBackend()
        var served = UserPreferences.defaults
        served.notification.newMessageEnabled = false
        mock.namedPreferencesResult = served
        let consents = MockConsentService()
        manager.consentService = consents

        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())
        subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: "notification"))
        await Self.settleCoalescingWindow()

        XCTAssertEqual(mock.namedReads, [[.notification]])
        XCTAssertEqual(mock.getAllPreferencesCallCount, 1, "la lecture complète du départ, et aucune autre")
        XCTAssertEqual(consents.consentsCallCount, 0, "une catégorie qui bouge ne relit pas les consentements")
        XCTAssertFalse(manager.notification.newMessageEnabled)
        XCTAssertEqual(manager.audio.ttsEnabled, held.audio.ttsEnabled,
                       "les défauts d'une catégorie non servie n'écrasent jamais la valeur tenue")
    }

    /// Un interrupteur basculé ici coûtait un PATCH puis trois lectures : la passerelle renvoie l'annonce à l'émetteur.
    func test_remoteBroadcast_theEchoOfMyWrite_readsNothing_andTheNextAnnouncementReads() async throws {
        let mock = MockPreferenceService()
        mock.namedPreferencesResult = .defaults
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())
        manager.updateVideo { $0.mirrorLocalVideo.toggle() }
        await manager.resumeOrphanedPendingSyncs([.video])

        subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: "video"))
        await Self.settleCoalescingWindow()
        XCTAssertEqual(mock.namedReads, [])

        subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: "video"))
        await Self.settleCoalescingWindow()
        XCTAssertEqual(mock.namedReads, [[.video]], "un second appareil a changé la même catégorie")
    }

    func test_remoteBroadcast_theEchoAfterAStaleRead_readsAgain() async throws {
        let mock = MockPreferenceService()
        mock.namedPreferencesResult = .defaults
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())
        manager.updateVideo { $0.mirrorLocalVideo.toggle() }
        await manager.resumeOrphanedPendingSyncs([.video])
        // Lue avant l'écriture : elle rend l'ancienne valeur.
        mock.allPreferencesResult = .defaults
        await manager.fetchFromBackend()

        subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: "video"))
        await Self.settleCoalescingWindow()

        XCTAssertEqual(mock.namedReads, [[.video]])
    }

    func test_remoteBroadcast_conversationScope_doesNotRefetch() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.allPreferencesResult = .defaults

        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())

        subject.send(UserPreferencesUpdatedEvent(
            userId: "u1", category: "notification", conversationId: "conv1", isPinned: true
        ))
        await Self.settleCoalescingWindow()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 0,
                       "chaque épinglage venu d'un autre appareil ne doit pas coûter une lecture des sept blocs")
    }

    func test_remoteBroadcast_notAuthenticated_doesNotRefetch() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { false }
        mock.allPreferencesResult = .defaults

        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())

        subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: "privacy"))
        await Self.settleCoalescingWindow()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 0,
                       "la garde d'authentification de fetchFromBackend vaut aussi sur ce chemin")
    }

    /// L'ÉCHO. Le gateway renvoie la diffusion au compte ÉMETTEUR : l'appareil
    /// qui vient de basculer un interrupteur reçoit l'annonce de son propre
    /// geste, et la relecture qu'elle déclenche court contre le PATCH encore
    /// en vol. Sans le veto `pendingCategories`, le réglage que l'utilisateur
    /// vient de changer REVIENT tout seul à l'ancienne valeur — pire qu'un
    /// réglage périmé, puisqu'il l'a vu changer puis se défaire (cycle 132,
    /// leçon 310, tranchée ici par le veto qui existait déjà).
    func test_remoteBroadcast_echoOfOwnPendingEdit_doesNotUndoTheGesture() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        // Valeur SERVEUR périmée : celle d'avant le geste local.
        mock.allPreferencesResult = .defaults
        XCTAssertTrue(UserNotificationPreferences.defaults.newMessageEnabled,
                      "précondition : la valeur serveur périmée est bien l'inverse du geste ci-dessous")

        manager.updateNotification { $0.newMessageEnabled = false }
        XCTAssertTrue(manager.pendingCategories.contains(.notification),
                      "précondition : le geste local est marqué pending avant son debounce")

        let subject = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
        manager.observeRemotePreferenceBroadcast(subject.eraseToAnyPublisher())

        subject.send(UserPreferencesUpdatedEvent(userId: "u1", category: "notification"))
        await Self.settleCoalescingWindow()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 1, "précondition : la relecture a bien eu lieu")
        XCTAssertFalse(manager.notification.newMessageEnabled,
                       "l'écho de son propre geste ne doit pas rendre à l'utilisateur la valeur qu'il vient de quitter")
    }

    // MARK: - observeSocketReconnection (le quatrième déclencheur — PÉRENNE)
    //
    // Le second déclencheur PÉRENNE, à parité d'Android (#4197) et du web
    // (#4209) : une reconnexion socket relit les blocs, car une diffusion émise
    // pendant la coupure n'est jamais rejouée. Les témoins poussent leur propre
    // sujet dans le seam d'injection plutôt que le publisher du socket partagé.

    func test_socketReconnect_refetchesAndAppliesRemoteValue() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        var remote = UserPreferences.defaults
        remote.notification.newMessageEnabled = false
        mock.allPreferencesResult = remote

        let subject = PassthroughSubject<Void, Never>()
        manager.observeSocketReconnection(subject.eraseToAnyPublisher())

        subject.send(())
        await Self.settleReconnect()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 1,
                       "une reconnexion relit — une diffusion manquée pendant la coupure n'est jamais rejouée")
        XCTAssertFalse(manager.notification.newMessageEnabled,
                       "et la valeur relue atteint le bloc en mémoire")
    }

    /// Un retour dans l'app donne deux déclencheurs dans la même seconde : une seule relecture.
    func test_foregroundThenReconnect_readsOnce() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.allPreferencesResult = .defaults
        let consents = MockConsentService()
        manager.consentService = consents
        let subject = PassthroughSubject<Void, Never>()
        manager.observeSocketReconnection(subject.eraseToAnyPublisher())

        let preferences: UserPreferencesManager = manager
        async let foreground = preferences.fetchFromBackend()
        async let settings = preferences.fetchFromBackend()
        let answers = await [foreground, settings]
        subject.send(())
        await Self.settleReconnect()

        XCTAssertEqual(answers, [true, true])
        XCTAssertEqual(mock.getAllPreferencesCallCount, 1)
        XCTAssertEqual(consents.consentsCallCount, 1)
    }

    // MARK: - UNE lecture par retour (#26646)

    private static let joined = PreferencesSnapshot(
        preferences: .defaults, categories: [], conversations: [],
        consents: [ConsentEntry(purpose: ConsentPurpose.allCases[0].rawValue, granted: true, grantedAt: nil, policyVersion: "1")],
        translationRules: [])

    func test_fetchFromBackend_withTheBlocksJoined_readsNoUnitRoute() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.snapshotResult = Self.joined
        let consents = MockConsentService()
        manager.consentService = consents

        await manager.fetchFromBackend()

        XCTAssertEqual(mock.snapshotCallCount, 1)
        XCTAssertEqual(consents.consentsCallCount, 0)
        XCTAssertEqual(manager.grantedConsents, [ConsentPurpose.allCases[0]])
    }

    /// Un bloc en panne se lit à sa route, et lui seul.
    func test_fetchFromBackend_aMissingBlock_isReadAtItsRoute() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.snapshotResult = PreferencesSnapshot(
            preferences: .defaults, categories: [], conversations: [], consents: nil, translationRules: [])
        let consents = MockConsentService()
        manager.consentService = consents

        await manager.fetchFromBackend()

        XCTAssertEqual(consents.consentsCallCount, 1)
    }

    /// La liste de conversations et les réglages partagent la lecture du retour ; une lecture antérieure à la coupure ne
    /// la rattrape pas.
    func test_servedLists_sharesAReadStartedSince_andRereadsAnOlderOne() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.snapshotResult = Self.joined
        let before = Date()
        await manager.fetchFromBackend()

        let shared = await manager.servedLists(readAfter: before)
        XCTAssertNotNil(shared?.everyCategory)
        XCTAssertEqual(mock.snapshotCallCount, 1)

        _ = await manager.servedLists(readAfter: Date())
        XCTAssertEqual(mock.snapshotCallCount, 2)
    }

    /// Sockets gardés vivants : aucune reconnexion ne viendra, le retour relit de lui-même (règles de traduction, #26310).
    func test_foreground_withTheSocketKept_readsAtOnce() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.snapshotResult = Self.joined
        let returns = PassthroughSubject<Void, Never>()
        manager.observeForeground(
            returns.eraseToAnyPublisher(), reconnections: Empty().eraseToAnyPublisher(), isConnected: { true })

        returns.send(())
        await Self.settleReconnect()

        XCTAssertEqual(mock.snapshotCallCount, 1)
    }

    /// Socket coupé : la lecture attend la reconnexion, qui en demanderait une seconde.
    func test_foreground_withTheSocketDown_readsOnceTheConnectionIsBack() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.snapshotResult = Self.joined
        let returns = PassthroughSubject<Void, Never>()
        let reconnections = PassthroughSubject<Void, Never>()
        manager.observeSocketReconnection(reconnections.eraseToAnyPublisher())
        manager.observeForeground(
            returns.eraseToAnyPublisher(), reconnections: reconnections.eraseToAnyPublisher(), isConnected: { false })

        returns.send(())
        await Self.settleReconnect()
        XCTAssertEqual(mock.snapshotCallCount, 0)

        reconnections.send(())
        await Self.settleReconnect()
        XCTAssertEqual(mock.snapshotCallCount, 1)
    }

    /// L'écran des réglages tolère une lecture d'une minute (`maximumAge: 60`) ; au-delà il relit.
    func test_fetchFromBackend_withinTheAgeTheCallerAccepts_readsNothing() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        mock.allPreferencesResult = .defaults

        manager.answeredAt[.preferences] = Date(timeIntervalSinceNow: -40)
        await manager.fetchFromBackend(maximumAge: 60)
        XCTAssertEqual(mock.getAllPreferencesCallCount, 0)

        manager.answeredAt[.preferences] = Date(timeIntervalSinceNow: -80)
        await manager.fetchFromBackend(maximumAge: 60)
        XCTAssertEqual(mock.getAllPreferencesCallCount, 1)
    }

    func test_fetchFromBackend_aFailedReadIsNotKept() async {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }

        let failed = await manager.fetchFromBackend()
        mock.allPreferencesResult = .defaults
        let served = await manager.fetchFromBackend()

        XCTAssertFalse(failed)
        XCTAssertTrue(served)
        XCTAssertEqual(mock.getAllPreferencesCallCount, 2)
    }

    func test_socketReconnect_twoBursts_fetchesInArrivalOrder() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        var stale = UserPreferences.defaults
        stale.notification.newMessageEnabled = true
        var latest = UserPreferences.defaults
        latest.notification.newMessageEnabled = false
        mock.queuedResults = [stale, latest]

        let subject = PassthroughSubject<Void, Never>()
        manager.observeSocketReconnection(subject.eraseToAnyPublisher())

        subject.send(())
        await Self.settleReconnect()
        manager.answeredAt[.preferences] = .distantPast
        subject.send(())
        await Self.settleReconnect()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 2)
        XCTAssertFalse(manager.notification.newMessageEnabled,
                       "la seconde réponse est appliquée en dernier")
    }

    func test_socketReconnect_notAuthenticated_doesNotRefetch() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { false }
        mock.allPreferencesResult = .defaults

        let subject = PassthroughSubject<Void, Never>()
        manager.observeSocketReconnection(subject.eraseToAnyPublisher())

        subject.send(())
        await Self.settleReconnect()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 0,
                       "la garde d'authentification de fetchFromBackend vaut aussi sur ce chemin")
    }

    /// Le veto `pendingCategories`. Une reconnexion RELIT pendant que l'outbox
    /// draine encore le geste local en vol : sans le veto (via `applyRemote`), la
    /// valeur SERVEUR périmée écraserait le réglage que l'utilisateur vient de
    /// changer — pire qu'un bloc périmé, puisqu'il l'a vu changer puis se défaire
    /// (leçon 310, tranchée par le veto qui existait déjà).
    func test_socketReconnect_pendingLocalEdit_isNotUndone() async throws {
        let mock = MockPreferenceService()
        manager.service = mock
        manager.isAuthenticatedOverride = { true }
        // Valeur SERVEUR périmée : celle d'avant le geste local.
        mock.allPreferencesResult = .defaults
        XCTAssertTrue(UserNotificationPreferences.defaults.newMessageEnabled,
                      "précondition : la valeur serveur périmée est bien l'inverse du geste ci-dessous")

        manager.updateNotification { $0.newMessageEnabled = false }
        XCTAssertTrue(manager.pendingCategories.contains(.notification),
                      "précondition : le geste local est marqué pending avant son debounce")

        let subject = PassthroughSubject<Void, Never>()
        manager.observeSocketReconnection(subject.eraseToAnyPublisher())

        subject.send(())
        await Self.settleReconnect()

        XCTAssertEqual(mock.getAllPreferencesCallCount, 1, "précondition : la relecture a bien eu lieu")
        XCTAssertFalse(manager.notification.newMessageEnabled,
                       "une relecture déclenchée par la reconnexion ne rend pas à l'utilisateur la valeur qu'il vient de quitter")
    }

    /// Attend la fenêtre de regroupement de production, plus une marge pour le
    /// `Task` que le sink lance et le hop d'acteur de `fetchFromBackend()`.
    /// La fenêtre est LUE sur le code de production, jamais recopiée.
    private static func settleCoalescingWindow() async {
        let window = UserPreferencesManager.remoteRefreshCoalescingWindow
        try? await Task.sleep(nanoseconds: UInt64((window + 0.35) * 1_000_000_000))
    }

    /// Le chemin de reconnexion n'a PAS de fenêtre de regroupement (un
    /// `didReconnect` par reconnexion réelle, `fetchFromBackend` idempotent) :
    /// on n'attend que le `Task` du sink et le hop d'acteur.
    private static func settleReconnect() async {
        try? await Task.sleep(nanoseconds: 350_000_000)
    }
}

// MARK: - Test Doubles

/// Minimal `PreferenceServiceProviding` conformer for
/// `UserPreferencesManagerTests`' `fetchFromBackend()` integration tests.
/// Only `getAllPreferences` is exercised by those tests; every other
/// requirement is stubbed to a harmless default since the protocol has no
/// default implementation for them (see the cache-first accessors, which
/// DO have one, in `PreferenceService.swift`).
private final class MockPreferenceService: PreferenceServiceProviding, @unchecked Sendable {
    var allPreferencesResult: UserPreferences?
    var queuedResults: [UserPreferences] = []
    private(set) var getAllPreferencesCallCount = 0

    func getCategories() async throws -> [ConversationCategory] { [] }

    func getConversationPreferences(conversationId: String) async throws -> APIConversationPreferences {
        throw MockPreferenceServiceError.notStubbed
    }

    func updateConversationPreferences(conversationId: String, request: UpdateConversationPreferencesRequest) async throws {}

    func patchCategory(id: String, isExpanded: Bool) async throws {}

    func getAllPreferences() async throws -> UserPreferences {
        getAllPreferencesCallCount += 1
        if !queuedResults.isEmpty { return queuedResults.removeFirst() }
        guard let allPreferencesResult else { throw MockPreferenceServiceError.notStubbed }
        return allPreferencesResult
    }

    /// Posé, `GET /me/preferences?include=` répond ceci ; `nil`, une passerelle qui ne joint rien.
    var snapshotResult: PreferencesSnapshot?
    private(set) var snapshotCallCount = 0

    func getPreferencesSnapshot() async throws -> PreferencesSnapshot {
        guard let snapshotResult else { return PreferencesSnapshot(preferences: try await getAllPreferences()) }
        snapshotCallCount += 1
        return snapshotResult
    }

    /// Posé, `GET /me/preferences?categories=` répond ceci ; `nil`, il répond comme la lecture complète.
    var namedPreferencesResult: UserPreferences?
    private(set) var namedReads: [Set<PreferenceCategory>] = []

    func getPreferences(_ categories: Set<PreferenceCategory>) async throws -> UserPreferences {
        guard let namedPreferencesResult else { return try await getAllPreferences() }
        namedReads.append(categories)
        return namedPreferencesResult
    }

    func patchPreferences<T: Encodable>(category: PreferenceCategory, body: T) async throws {}

    func resetPreferences(category: PreferenceCategory) async throws {}

    func createCategory(name: String, color: String?, icon: String?) async throws -> ConversationCategory {
        throw MockPreferenceServiceError.notStubbed
    }

    func getMyConversationTags() async throws -> [String] { [] }
}

private enum MockPreferenceServiceError: Error {
    case notStubbed
}
