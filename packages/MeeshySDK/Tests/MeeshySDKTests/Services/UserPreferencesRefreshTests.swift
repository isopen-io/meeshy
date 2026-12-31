import XCTest
import Combine
@testable import MeeshySDK

/// Revenir dans l'app ne redemande que les réglages (#26646) : les accords et les paires de langues ont leur propre
/// fraîcheur. Les services sont les vrais, sur les charges que la passerelle sert ; seules les requêtes sont doublées.
@MainActor
final class UserPreferencesRefreshTests: XCTestCase {

    private static let preferences = "/me/preferences"
    private static let consents = "/me/consents"
    private static let translationRules = "/translation-display"
    private static let everything = [preferences, consents, translationRules]
    private static let spanishToFrench = TranslationDisplay.DefaultRule(source: "es", target: "fr", kind: .message, engine: .meeshy)

    private var manager: UserPreferencesManager!
    private var api: MockAPIClient!

    override func setUp() {
        super.setUp()
        api = MockAPIClient()
        api.stubWire(Self.preferences, json: Self.preferencesWire(showOnlineStatus: true))
        api.stubWire(Self.consents, json: Self.consentsWire(voiceProfile: true))
        api.stubWire(Self.translationRules, json: Self.rulesWire(open: true))
        manager = UserPreferencesManager.shared
        manager.resetSession()
        manager.service = PreferenceService(api: api)
        manager.consentService = ConsentService(api: api)
        manager.translationRulesAPI = api
        manager.isAuthenticatedOverride = { true }
    }

    override func tearDown() {
        manager.isAuthenticatedOverride = nil
        manager.service = PreferenceService.shared
        manager.consentService = ConsentService.shared
        manager.translationRulesAPI = APIClient.shared
        manager.resetSession()
        super.tearDown()
    }

    // MARK: - Une reconnexion coûte une requête

    func test_socketReconnect_withinTheWindow_asksOnlyForThePreferences() async {
        await manager.fetchFromBackend()
        XCTAssertEqual(asked(), Self.everything, "la première lecture d'une session prend les trois")
        age(by: UserPreferencesManager.refreshFreshness + 1)
        api.stubWire(Self.preferences, json: Self.preferencesWire(showOnlineStatus: false))

        let askedAgain = await askedDuring { await self.reconnect() }

        XCTAssertEqual(askedAgain, [Self.preferences])
        XCTAssertFalse(manager.privacy.showOnlineStatus, "un réglage changé pendant la coupure arrive")
        XCTAssertTrue(manager.voiceConsentGranted)
        XCTAssertEqual(openPairs(), [Self.spanishToFrench])
    }

    func test_socketReconnect_afterTheWindow_learnsTheWithdrawnConsentAndTheClosedPair() async {
        await manager.fetchFromBackend()
        age(by: UserPreferencesManager.unannouncedFreshness + 1)
        api.stubWire(Self.consents, json: Self.consentsWire(voiceProfile: false))
        api.stubWire(Self.translationRules, json: Self.rulesWire(open: false))

        let askedAgain = await askedDuring { await self.reconnect() }

        XCTAssertEqual(askedAgain, Self.everything)
        XCTAssertFalse(manager.voiceConsentGranted)
        XCTAssertEqual(openPairs(), [], "le serveur referme une paire sans nouvelle version de l'app")
    }

    /// Les Réglages demandent moins d'une minute d'âge, accords compris.
    func test_fetchFromBackend_withAMaximumAge_appliesItToTheThreeReads() async {
        await manager.fetchFromBackend()
        age(by: 61)

        let askedAgain = await askedDuring { await self.manager.fetchFromBackend(maximumAge: 60) }

        XCTAssertEqual(askedAgain, Self.everything)
    }

    func test_fetchFromBackend_afterTheClockWentBack_asksAgain() async {
        await manager.fetchFromBackend()
        age(by: -3600)

        let askedAgain = await askedDuring { await self.manager.fetchFromBackend() }

        XCTAssertEqual(askedAgain, Self.everything)
    }

    func test_resetSession_theNextAccountAsksForTheThreeReads() async {
        await manager.fetchFromBackend()
        manager.resetSession()

        let askedAgain = await askedDuring { await self.manager.fetchFromBackend() }

        XCTAssertEqual(askedAgain, Self.everything)
    }

    /// Le compte suivant peut être sur un autre serveur : les paires du premier ne le suivent pas.
    func test_resetSession_aRulesAnswerThatArrivesAfterIt_isNotKept() async {
        let gate = HeldResponse()
        api.beforeResponse = { endpoint, _ in
            if endpoint == "/translation-display" { await gate.wait() }
        }
        let preferences: UserPreferencesManager = manager
        let refresh = Task { await preferences.fetchFromBackend() }
        await gate.waitForArrival()

        manager.resetSession()
        await gate.open()
        _ = await refresh.value

        XCTAssertEqual(openPairs(), [])
        XCTAssertNil(manager.answeredAt[.translationRules], "le compte suivant les demande")
    }

    // MARK: - Un retour sans reconnexion (appel en cours)

    func test_foreground_withinTheWindow_asksNothing() async {
        await manager.fetchFromBackend()
        age(by: UserPreferencesManager.unannouncedFreshness - 30)

        let askedAgain = await askedDuring { await self.comeBack() }

        XCTAssertEqual(askedAgain, [])
    }

    /// Relire les seules préférences ne fait pas passer le reste pour relu : l'accord retiré ailleurs s'apprend.
    func test_foreground_whenOnlyThePreferencesAreRecent_asksForTheRest() async {
        await manager.fetchFromBackend()
        age(by: 240)
        await reconnect()
        age(by: 120)
        api.stubWire(Self.consents, json: Self.consentsWire(voiceProfile: false))
        api.stubWire(Self.translationRules, json: Self.rulesWire(open: false))

        let askedAgain = await askedDuring { await self.comeBack() }

        XCTAssertEqual(askedAgain, [Self.consents, Self.translationRules])
        XCTAssertFalse(manager.voiceConsentGranted)
        XCTAssertEqual(openPairs(), [])
    }

    func test_foreground_afterFailedConsents_asksForThemAlone() async {
        failing(Self.consents, with: .server(statusCode: 503, message: "indisponible"))
        await manager.fetchFromBackend()
        api.errorForRequest = nil
        age(by: 60)

        let askedAgain = await askedDuring { await self.comeBack() }

        XCTAssertEqual(askedAgain, [Self.consents])
        XCTAssertTrue(manager.voiceConsentGranted)
    }

    // MARK: - Un échec se relit, lui seul

    func test_fetchFromBackend_whenTheConsentsFailed_asksForThemAloneAtTheNextRead() async {
        failing(Self.consents, with: .server(statusCode: 503, message: "indisponible"))
        let served = await manager.fetchFromBackend()
        XCTAssertTrue(served, "les réglages, eux, ont été servis")
        XCTAssertFalse(manager.voiceConsentGranted)
        api.errorForRequest = nil

        let askedAgain = await askedDuring { await self.manager.fetchFromBackend() }

        XCTAssertEqual(askedAgain, [Self.consents])
        XCTAssertTrue(manager.voiceConsentGranted)
    }

    func test_fetchFromBackend_whenTheRulesFailed_asksForThemAloneAtTheNextRead() async {
        failing(Self.translationRules, with: .network(.timeout))
        await manager.fetchFromBackend()
        XCTAssertEqual(openPairs(), [])
        api.errorForRequest = nil

        let askedAgain = await askedDuring { await self.manager.fetchFromBackend() }

        XCTAssertEqual(askedAgain, [Self.translationRules])
        XCTAssertEqual(openPairs(), [Self.spanishToFrench])
    }

    // MARK: - Une passerelle plus ancienne (#9223)

    /// La production du 2026-12-24 n'a pas `GET /translation-display` : Fastify y répond son 404 de route. C'est une
    /// réponse, pas un échec : la reconnexion reste à une requête.
    func test_socketReconnect_onAGatewayWithoutTheRulesRoute_asksOnlyForThePreferences() async {
        failing(Self.translationRules, with: .server(statusCode: 404, message: "Route GET:/api/v1/translation-display not found"))
        await manager.fetchFromBackend()
        XCTAssertEqual(openPairs(), [], "sans paire ouverte, chacun lit l'original")
        XCTAssertTrue(manager.voiceConsentGranted, "les accords n'en dépendent pas")
        age(by: UserPreferencesManager.refreshFreshness + 1)

        let askedAgain = await askedDuring { await self.reconnect() }

        XCTAssertEqual(askedAgain, [Self.preferences])
    }

    // MARK: - Un accord écrit d'ici

    /// Le profil vocal écrit ses accords par `/voice/profile` : la reconnexion suivante les relit sans attendre la fenêtre.
    func test_voiceProfileWrites_makeTheNextReadAskForTheConsents() async throws {
        let voice = VoiceProfileService(api: api)
        api.stubWire("/voice/profile/consent", json: Self.voiceConsentWire)
        api.stubWire("/voice/profile", json: #"{"success":true,"data":{"deleted":true}}"#)
        let writes: [(name: String, write: () async throws -> Void)] = [
            ("grantConsent", { _ = try await voice.grantConsent() }),
            ("toggleVoiceCloning", { try await voice.toggleVoiceCloning(enabled: true) }),
            ("revokeConsent", { try await voice.revokeConsent() }),
            ("deleteProfile", { try await voice.deleteProfile() }),
        ]
        for (name, write) in writes {
            await manager.fetchFromBackend(maximumAge: 0)
            try await write()

            let askedAgain = await askedDuring { await self.manager.fetchFromBackend() }

            XCTAssertEqual(askedAgain, [Self.consents], name)
        }
    }

    /// La coupure qui perd la réponse d'un retrait est aussi celle qui reconnecte : le serveur a pu l'écrire.
    func test_consentWrites_whoseAnswerWasLost_makeTheNextReadAskForTheConsents() async {
        let voice = VoiceProfileService(api: api)
        api.stubError("/voice/profile/consent", error: MeeshyError.network(.timeout))
        api.stubError(Self.consents + "/voice-cloning", error: MeeshyError.network(.timeout))
        let preferences: UserPreferencesManager = manager
        let writes: [(name: String, write: () async throws -> Void)] = [
            ("revokeConsent", { try await voice.revokeConsent() }),
            ("grantVoiceAutoTranslationConsent", { try await preferences.grantVoiceAutoTranslationConsent() }),
        ]
        for (name, write) in writes {
            await manager.fetchFromBackend(maximumAge: 0)
            do {
                try await write()
                XCTFail("\(name) devait échouer")
            } catch {}

            let askedAgain = await askedDuring { await self.manager.fetchFromBackend() }

            XCTAssertEqual(askedAgain, [Self.consents], name)
        }
    }

    /// Partie avant l'octroi, revenue après : elle dirait « pas accordé » pour toute la fenêtre.
    func test_grantVoiceAutoTranslationConsent_isNotErasedByAReadThatLeftBeforeIt() async throws {
        api.stubWire(Self.consents, json: Self.consentsWire(voiceProfile: false))
        api.stubWire(Self.consents + "/voice-cloning", json: Self.grantedCloningWire)
        let gate = HeldResponse()
        api.beforeResponse = { endpoint, _ in
            if endpoint == "/me/consents" { await gate.wait() }
        }
        let preferences: UserPreferencesManager = manager
        let refresh = Task { await preferences.fetchFromBackend() }
        await gate.waitForArrival()

        try await manager.grantVoiceAutoTranslationConsent()
        await gate.open()
        _ = await refresh.value

        XCTAssertTrue(manager.voiceConsentGranted)
        XCTAssertTrue(manager.voiceCloningConsentGranted)
    }

    // MARK: - Outils

    /// Les lectures parties jusqu'ici, dans l'ordre de `everything` : elles partent ensemble.
    private func asked() -> [String] {
        let endpoints = api.requests.filter { $0.method == "GET" }.map(\.endpoint)
        return Self.everything.flatMap { read in endpoints.filter { $0 == read } }
    }

    private func askedDuring(_ action: @MainActor () async -> Void) async -> [String] {
        let before = asked()
        await action()
        let after = asked()
        return Self.everything.flatMap { read in
            Array(repeating: read, count: after.filter { $0 == read }.count - before.filter { $0 == read }.count)
        }
    }

    private func age(by seconds: TimeInterval) {
        manager.answeredAt = manager.answeredAt.mapValues { $0.addingTimeInterval(-seconds) }
    }

    private func reconnect() async {
        let socket = PassthroughSubject<Void, Never>()
        manager.observeSocketReconnection(socket.eraseToAnyPublisher())
        socket.send(())
        await Self.settle()
    }

    private func comeBack() async {
        let foreground = PassthroughSubject<Void, Never>()
        manager.observeForeground(foreground.eraseToAnyPublisher())
        foreground.send(())
        await Self.settle()
    }

    private static func settle() async {
        try? await Task.sleep(nanoseconds: 350_000_000)
    }

    private func failing(_ endpoint: String, with error: MeeshyError) {
        api.errorForRequest = { $0.endpoint == endpoint ? error : nil }
    }

    private func openPairs() -> [TranslationDisplay.DefaultRule] {
        TranslationDisplayStore.shared.settings().rules
    }

    private actor HeldResponse {
        private var arrived = false
        private var isOpen = false
        private var waiters: [CheckedContinuation<Void, Never>] = []

        func wait() async {
            arrived = true
            guard !isOpen else { return }
            await withCheckedContinuation { waiters.append($0) }
        }

        func waitForArrival() async {
            while !arrived { await Task.yield() }
        }

        func open() {
            isOpen = true
            waiters.forEach { $0.resume() }
            waiters = []
        }
    }

    // MARK: - Ce que la passerelle sert

    private static func preferencesWire(showOnlineStatus: Bool) -> String {
        """
        {"success":true,"data":{
          "privacy":{"showOnlineStatus":\(showOnlineStatus),"showLastSeen":true,"showReadReceipts":true,"showTypingIndicator":true,
            "showForwardSource":true,"saveMediaToGallery":false,"allowAnalytics":false,"encryptionPreference":"optional"},
          "audio":{"transcriptionEnabled":true,"audioTranslationEnabled":true,"ttsEnabled":true,"audioQuality":"high"},
          "message":{"sendOnEnter":true,"autoTranslateIncoming":false,"autoTranslateLanguages":[]},
          "notification":{"pushEnabled":true,"newMessageEnabled":true,"dndEnabled":false,"dndDays":[],"dndUtcOffsetMinutes":0},
          "video":{"videoQuality":"auto","mirrorLocalVideo":true},
          "document":{"autoDownloadEnabled":false,"autoDownloadMaxSize":10},
          "application":{"theme":"auto","interfaceLanguage":"en","autoTranslateEnabled":true}
        }}
        """
    }

    private static func consentsWire(voiceProfile: Bool) -> String {
        let voice = voiceProfile ? #""granted":true,"grantedAt":"2026-12-01T10:00:00.000Z""# : #""granted":false,"revokedAt":null"#
        return """
        {"success":true,"data":{"consents":[
          {"purpose":"data-processing","granted":true,"grantedAt":"2026-12-01T10:00:00.000Z","policyVersion":"2026-08-30","source":"server"},
          {"purpose":"analytics","granted":false,"revokedAt":null,"policyVersion":"2026-08-30","source":"server"},
          {"purpose":"voice-data","granted":true,"grantedAt":"2026-12-01T10:00:00.000Z","policyVersion":"2026-08-30","source":"server"},
          {"purpose":"voice-profile",\(voice),"policyVersion":"2026-08-30","source":"server"},
          {"purpose":"voice-cloning","granted":false,"revokedAt":null,"policyVersion":"2026-08-30","source":"server"}
        ],"gameConsents":[],"derived":{"canTranscribeAudio":true,"canTranslateAudio":true,"canUseVoiceCloning":false,"canCollectAnalytics":false}}}
        """
    }

    private static func rulesWire(open: Bool) -> String {
        let rules = open ? #"{"source":"es","target":"fr","kind":"message","engine":"meeshy"}"# : ""
        return #"{"success":true,"data":{"defaultRules":[\#(rules)],"updatedAt":"2026-12-24T10:00:00.000Z"}}"#
    }

    private static let voiceConsentWire = """
        {"success":true,"data":{"voiceRecordingConsentAt":"2026-12-01T10:00:00.000Z","voiceCloningEnabledAt":null}}
        """

    private static let grantedCloningWire = """
        {"success":true,"data":{"purpose":"voice-cloning","granted":true,"grantedAt":"2026-12-01T10:00:00.000Z",\
        "policyVersion":"2026-08-30","source":"server"}}
        """
}
