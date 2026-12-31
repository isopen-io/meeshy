import Foundation
import UIKit
import Combine

@MainActor
public final class UserPreferencesManager: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    public static let shared = UserPreferencesManager()

    /// Injected closure to flush the outbox immediately after a preference mutation
    /// is enqueued. The SDK cannot import app-side OutboxFlushTrigger, so the app
    /// injects this at boot: `{ Task { await OutboxFlushTrigger.flushNow() } }`.
    /// If nil, the outbox drains on the next app boot/foreground transition only.
    public var onSettingsMutationEnqueued: (@Sendable () -> Void)?

    // MARK: - Published Preferences

    @Published public private(set) var privacy: PrivacyPreferences
    @Published public private(set) var audio: AudioPreferences
    @Published public private(set) var message: MessagePreferences
    @Published public private(set) var notification: UserNotificationPreferences
    @Published public private(set) var video: VideoPreferences
    @Published public private(set) var document: DocumentPreferences
    @Published public private(set) var application: ApplicationPreferences

    /// Les consentements que la passerelle a CONFIRMÉS (#6624) — rendus par
    /// `PUT /me/consents/{purpose}` à l'octroi, relus par `GET /me/consents`
    /// selon `BackendRead`. Jamais déduits d'un blob de préférences :
    /// seule la colonne `User` fait foi (#4180). `internal(set)` pour les
    /// témoins `@testable`.
    @Published public internal(set) var grantedConsents: Set<ConsentPurpose>

    @Published public private(set) var isSyncing = false
    @Published public private(set) var lastSyncDate: Date?

    // MARK: - Internals

    /// Var (not `let`) so `@testable` test targets can substitute a mock
    /// conforming to `PreferenceServiceProviding` — mirrors the
    /// `AuthManager.authService` injection seam. Needed for integration
    /// tests that drive `fetchFromBackend()`/`applyRemote` end-to-end
    /// without hitting the real network.
    internal var service: PreferenceServiceProviding = PreferenceService.shared
    /// Même couture que `service`, pour `GET`/`PUT /me/consents`.
    internal var consentService: ConsentServiceProviding = ConsentService.shared
    /// Même couture, pour `GET /translation-display`.
    internal var translationRulesAPI: any APIClientProviding = APIClient.shared
    private let encoder = JSONEncoder()
    var syncTasks: [PreferenceCategory: Task<Void, Never>] = [:]
    /// Avance à chaque changement local d'une catégorie (`scheduleSyncToBackend`).
    private var syncGenerations: [PreferenceCategory: Int] = [:]
    var cancellables = Set<AnyCancellable>()
    let refreshLane = OrderedEventLane()

    /// Ce qu'une relecture demande au serveur, chacun avec sa fraîcheur : l'échec de l'un ne passe pas pour une réponse.
    enum BackendRead {
        case preferences, consents, translationRules
    }

    struct InFlight {
        let number: Int
        let answer: Task<Bool, Never>
    }

    /// Les lectures en vol : premier plan, reconnexion et Réglages les attendent au lieu d'en lancer d'autres (#26646).
    var refreshing: [BackendRead: InFlight] = [:] {
        didSet { if isSyncing == refreshing.isEmpty { isSyncing = !refreshing.isEmpty } }
    }
    private var lastReadNumber = 0
    /// Quand le serveur a répondu pour la dernière fois à CE processus et à CE compte. Un échec n'y entre pas : la
    /// relecture suivante le redemande.
    var answeredAt: [BackendRead: Date] = [:]
    /// Les listes jointes à la dernière lecture des préférences, et l'instant de son DÉPART.
    private var snapshot: (startedAt: Date, served: PreferencesSnapshot)?
    /// La dernière lecture n'a joint aucun bloc : passerelle antérieure, chaque lecture unitaire part avec elle.
    private var gatewayJoinsNothing = false
    /// Avance à chaque accord écrit d'ici : ceux qu'une lecture partie avant lui a joints ne s'appliquent plus.
    private var consentWrites = 0
    /// Avance à la déconnexion : une lecture partie sous un compte ne s'applique jamais au suivant.
    var sessionGeneration = 0
    /// Les catégories qu'une diffusion vient d'annoncer et qui restent à relire.
    var announcedCategories: Set<PreferenceCategory> = []
    /// Mes écritures dont l'écho est attendu, avec l'heure de leur départ.
    var ownWrites: [PreferenceCategory: Date] = [:]

    /// Test-only override for the authentication gate used by
    /// `fetchFromBackend`/`syncCategoryToBackend`/`resetCategory`.
    /// Production always resolves through the live
    /// `AuthManager.shared.isAuthenticated`. `internal` (not `private`) so
    /// `@testable` targets can drive these flows deterministically WITHOUT
    /// touching the real `AuthManager.shared` singleton — flipping that
    /// shared instance's `$isAuthenticated` would also fire
    /// `observeAuth()`'s own `fetchFromBackend()` sink, racing the test's
    /// explicit call and leaking authenticated state across test files.
    internal var isAuthenticatedOverride: (() -> Bool)?

    var isUserAuthenticated: Bool {
        isAuthenticatedOverride?() ?? AuthManager.shared.isAuthenticated
    }

    /// Catégories avec une modification locale pas encore confirmée par le
    /// backend — depuis `scheduleSyncToBackend` (synchrone, avant le
    /// debounce de 1s) jusqu'à la fin de `syncCategoryToBackend` (PATCH ou
    /// enqueue outbox terminé). `applyRemote` ("server wins") DOIT les
    /// ignorer : sans ça, un `fetchFromBackend()` concurrent (foreground,
    /// login) écrase l'édition locale en attente avec la valeur serveur
    /// périmée, puis le debounce PATCHe cette même valeur périmée — la
    /// modification de l'utilisateur disparaît silencieusement. Accès
    /// `internal` (pas `private`) uniquement pour être observable/réinitialisable
    /// par les tests `@testable import`.
    var pendingCategories: Set<PreferenceCategory> = []

    private nonisolated static let keyPrefix = "meeshy_prefs_"
    private static let lastSyncKey = "meeshy_prefs_last_sync"
    private static let pendingCategoriesKey = "meeshy_prefs_pending_categories"
    private static let grantedConsentsKey = "meeshy_prefs_granted_consents"
    /// Suite App Group partagée avec les extensions (NSE, widgets). La clé
    /// miroir des préférences de notification est
    /// `appGroupNotificationPrefsKey` — lue par `NSEPreferencesGate` depuis le
    /// process de la NSE, donc `nonisolated` (constantes immuables Sendable).
    public nonisolated static let appGroupSuiteName = AppGroupPreferences.suiteName
    public nonisolated static let appGroupNotificationPrefsKey = AppGroupPreferences.notificationPreferencesKey
    static let minSyncInterval: TimeInterval = 5 * 60
    /// Accords et paires de langues n'ont pas d'événement : passé cet âge, la première occasion (retour dans l'app,
    /// reconnexion) apprend l'accord retiré ailleurs et la paire que le serveur ouvre ou referme (#26310). Aucune ne les
    /// redemande avant.
    static let unannouncedFreshness: TimeInterval = minSyncInterval
    /// Fenêtre de regroupement des diffusions de catégorie
    /// (`observeRemotePreferenceBroadcast`). `internal` pour que les témoins
    /// dérivent leur attente de la valeur de production plutôt que d'en
    /// recopier une jumelle.
    static let remoteRefreshCoalescingWindow: TimeInterval = 0.3
    /// Premier plan puis reconnexion tombent dans la même seconde : la seconde demande se contente de la lecture qui vient
    /// d'aboutir.
    public nonisolated static let refreshFreshness: TimeInterval = 5
    /// Au-delà, une diffusion n'est plus tenue pour l'écho de ma propre écriture.
    static let ownEchoWindow: TimeInterval = 10

    // MARK: - Init

    private init() {
        privacy = (Self.load(.privacy) as PrivacyPreferences?) ?? .defaults
        audio = (Self.load(.audio) as AudioPreferences?) ?? .defaults
        message = (Self.load(.message) as MessagePreferences?) ?? .defaults
        notification = (Self.load(.notification) as UserNotificationPreferences?) ?? .defaults
        video = (Self.load(.video) as VideoPreferences?) ?? .defaults
        document = (Self.load(.document) as DocumentPreferences?) ?? .defaults
        application = (Self.load(.application) as ApplicationPreferences?) ?? .defaults
        grantedConsents = Self.loadGrantedConsents()
        TranslationDisplayStore.shared.adoptAccount(application.translationDisplay)

        if let ts = UserDefaults.standard.object(forKey: Self.lastSyncKey) as? Date {
            lastSyncDate = ts
        }

        if let pending = Self.loadPendingCategories() {
            pendingCategories = pending
        }

        observeAuth()
        observeForeground()
        observeRemotePreferenceBroadcast()
        observeSocketReconnection()
    }

    // MARK: - Typed Update Methods (local-first)

    public func updatePrivacy(_ transform: (inout PrivacyPreferences) -> Void) {
        var copy = privacy; transform(&copy)
        guard copy != privacy else { return }
        privacy = copy
        persist(copy, category: .privacy)
        scheduleSyncToBackend(.privacy)
    }

    public func updateAudio(_ transform: (inout AudioPreferences) -> Void) {
        var copy = audio; transform(&copy)
        guard copy != audio else { return }
        audio = copy
        persist(copy, category: .audio)
        scheduleSyncToBackend(.audio)
    }

    public func updateMessage(_ transform: (inout MessagePreferences) -> Void) {
        var copy = message; transform(&copy)
        guard copy != message else { return }
        message = copy
        persist(copy, category: .message)
        scheduleSyncToBackend(.message)
    }

    public func updateNotification(_ transform: (inout UserNotificationPreferences) -> Void) {
        var copy = notification; transform(&copy)
        // Ré-estampille l'offset UTC du device à chaque écriture (voyage, DST) :
        // le gateway évalue la fenêtre DND dans l'heure locale utilisateur.
        copy.dndUtcOffsetMinutes = TimeZone.current.secondsFromGMT() / 60
        guard copy != notification else { return }
        notification = copy
        persist(copy, category: .notification)
        scheduleSyncToBackend(.notification)
    }

    public func updateVideo(_ transform: (inout VideoPreferences) -> Void) {
        var copy = video; transform(&copy)
        guard copy != video else { return }
        video = copy
        persist(copy, category: .video)
        scheduleSyncToBackend(.video)
    }

    public func updateDocument(_ transform: (inout DocumentPreferences) -> Void) {
        var copy = document; transform(&copy)
        guard copy != document else { return }
        document = copy
        persist(copy, category: .document)
        scheduleSyncToBackend(.document)
    }

    public func updateApplication(_ transform: (inout ApplicationPreferences) -> Void) {
        var copy = application; transform(&copy)
        guard copy != application else { return }
        application = copy
        persist(copy, category: .application)
        scheduleSyncToBackend(.application)
    }

    // MARK: - Convenience: Voice Consent (#6624 — PUT /me/consents)

    /// Consentement de définition du profil vocal CONFIRMÉ par la passerelle.
    public var voiceConsentGranted: Bool { grantedConsents.contains(.voiceProfile) }

    /// Traduction vocale utilisant le profil (clonage) CONFIRMÉE par la passerelle.
    public var voiceCloningConsentGranted: Bool { grantedConsents.contains(.voiceCloning) }

    /// Accorde en un geste la traduction vocale :
    /// 1. le consentement `voice-cloning` par `PUT /me/consents/voice-cloning`
    ///    — la passerelle horodate et pose chaque ancêtre manquant (profil
    ///    vocal, données vocales, traitement des données) ;
    /// 2. PUIS les features audio (transcription, traduction audio, TTS,
    ///    profil vocal), par `PATCH /me/preferences/audio`.
    ///
    /// Plus rien ne passe par `PATCH /me/preferences/application` : la
    /// passerelle y refuse les clés de consentement (#4180), et leur envoi
    /// rendait la catégorie entière inenregistrable (#6624).
    ///
    /// Un octroi refusé LÈVE avant toute écriture locale : ni consentement
    /// supposé, ni feature audio activée.
    public func grantVoiceAutoTranslationConsent() async throws {
        // Échec compris : une réponse perdue dans une coupure ne dit pas si le serveur a écrit.
        defer { noteConsentsWritten() }
        let entry = try await consentService.setConsent(.voiceCloning, granted: true)
        guard entry.granted else { throw ConsentServiceError.notGranted(.voiceCloning) }
        recordGrantedConsents(grantedConsents.union(ConsentPurpose.voiceCloning.lineage))
        updateAudio { audio in
            audio.transcriptionEnabled = true
            audio.audioTranslationEnabled = true
            audio.ttsEnabled = true
            audio.voiceProfileEnabled = true
        }
    }

    // MARK: - Backend Sync

    /// Relit ce qui a vieilli, en une fois : préférences, consentements et paires de langues ouvertes par le serveur. App
    /// ouverte, un réglage changé ailleurs arrive par diffusion ; une coupure peut l'avoir manquée, donc une reconnexion
    /// relit les préférences, et elles seules tant que le reste est dans sa fenêtre (`unannouncedFreshness`).
    /// `maximumAge` impose le même âge aux trois : l'écran qui les montre les veut toutes récentes.
    /// Rend `true` quand les préférences tenues sont celles que le serveur a servies.
    @discardableResult
    public func fetchFromBackend(maximumAge: TimeInterval? = nil) async -> Bool {
        await refresh(
            preferencesWithin: maximumAge ?? Self.refreshFreshness,
            unannouncedWithin: maximumAge ?? Self.unannouncedFreshness
        )
    }

    /// Les listes jointes à une lecture partie APRÈS `instant` (#26646) : une reconnexion ne rattrape rien avec une
    /// lecture qui la précède. `nil` : pas de compte, lecture en échec, ou passerelle qui ne joint rien.
    public func servedLists(readAfter instant: Date) async -> PreferencesSnapshot? {
        guard isUserAuthenticated else { return nil }
        _ = await refreshing[.preferences]?.answer.value
        if let snapshot, snapshot.startedAt >= instant { return snapshot.served }
        guard !gatewayJoinsNothing else { return nil }
        _ = await refresh(preferencesWithin: 0, unannouncedWithin: Self.unannouncedFreshness)
        return snapshot.flatMap { $0.startedAt >= instant ? $0.served : nil }
    }

    func refresh(preferencesWithin: TimeInterval, unannouncedWithin: TimeInterval) async -> Bool {
        guard isUserAuthenticated else { return false }
        let generation = sessionGeneration
        let asked = Date()
        let preferences = reading(.preferences, within: preferencesWithin, askedAt: asked)
        // Cette lecture joint les deux autres : elles ne partent seules que si elle ne les a pas rapportées.
        if !gatewayJoinsNothing { _ = await preferences?.value }
        guard generation == sessionGeneration else { return false }
        let consents = reading(.consents, within: unannouncedWithin, askedAt: asked)
        let rules = reading(.translationRules, within: unannouncedWithin, askedAt: asked)
        _ = await consents?.value
        _ = await rules?.value
        return await preferences?.value ?? true
    }

    /// La lecture en vol, partagée ; `nil` quand la réponse tenue a moins de `maximumAge`, ou date d'après `asked`.
    private func reading(_ read: BackendRead, within maximumAge: TimeInterval, askedAt asked: Date) -> Task<Bool, Never>? {
        if let inFlight = refreshing[read] { return inFlight.answer }
        if let answered = answeredAt[read] {
            let age = Date().timeIntervalSince(answered)
            if age >= 0, age < maximumAge || answered >= asked { return nil }
        }
        lastReadNumber += 1
        let number = lastReadNumber
        let answer = Task {
            let adopt = await self.answer(to: read)
            // Détachée entre-temps (déconnexion, accord écrit d'ici) : ce qu'elle rapporte est périmé.
            guard self.refreshing[read]?.number == number else { return false }
            self.refreshing[read] = nil
            guard let adopt else { return false }
            adopt()
            self.answeredAt[read] = Date()
            return true
        }
        refreshing[read] = InFlight(number: number, answer: answer)
        return answer
    }

    /// Ce que la réponse change ici ; `nil` sans réponse, et les valeurs locales restent.
    private func answer(to read: BackendRead) async -> (@MainActor () -> Void)? {
        switch read {
        case .preferences:
            let startedAt = Date()
            let writes = consentWrites
            guard let served = try? await service.getPreferencesSnapshot() else { return nil }
            return { self.adopt(served, startedAt: startedAt, consentsHeld: writes == self.consentWrites) }
        case .consents:
            guard let served = try? await consentService.consents() else { return nil }
            return { self.adoptConsents(served) }
        case .translationRules:
            guard await TranslationDisplayStore.shared.refreshRules(api: translationRulesAPI) else { return nil }
            return {}
        }
    }

    /// Un bloc joint vaut la réponse de sa route ; absent, il laisse sa lecture due.
    private func adopt(_ served: PreferencesSnapshot, startedAt: Date, consentsHeld: Bool) {
        applyRemote(served.preferences, only: Set(PreferenceCategory.allCases))
        snapshot = (startedAt, served)
        gatewayJoinsNothing = served.carriesNoBlock
        let instant = Date()
        if consentsHeld, let consents = served.consents {
            adoptConsents(consents)
            answeredAt[.consents] = instant
        }
        if let rules = served.translationRules {
            TranslationDisplayStore.shared.adoptRules(rules)
            answeredAt[.translationRules] = instant
        }
        lastSyncDate = instant
        UserDefaults.standard.set(instant, forKey: Self.lastSyncKey)
    }

    /// Le serveur fait foi : un retrait fait ailleurs (web, assistant du profil vocal) retire l'octroi local.
    private func adoptConsents(_ served: [ConsentEntry]) {
        recordGrantedConsents(Set(served.filter(\.granted).compactMap(\.consentPurpose)))
    }

    /// Un accord vient d'être écrit d'ici, ou a pu l'être : une lecture partie avant lui ne s'applique plus, et la
    /// prochaine reconnexion relit les accords sans attendre leur fenêtre.
    func noteConsentsWritten() {
        consentWrites += 1
        refreshing.removeValue(forKey: .consents)?.answer.cancel()
        answeredAt[.consents] = nil
    }

    public func resetToDefaults() {
        privacy = .defaults; persist(privacy, category: .privacy)
        audio = .defaults; persist(audio, category: .audio)
        message = .defaults; persist(message, category: .message)
        notification = .defaults; persist(notification, category: .notification)
        video = .defaults; persist(video, category: .video)
        document = .defaults; persist(document, category: .document)
        application = .defaults; persist(application, category: .application)
    }

    // MARK: - Session quiesce (P1 — logout)

    /// Réinitialise les @Published aux defaults ET supprime les clés UserDefaults
    /// pour que la session suivante (autre user sur le même device) ne re-hydrate
    /// pas les préférences du user précédent depuis le disque. Différent de
    /// `resetToDefaults()` qui persiste les defaults — ici on PURGE le disque.
    /// Câblée depuis `AuthManager.logout()`.
    public func resetSession() {
        privacy = .defaults
        audio = .defaults
        message = .defaults
        notification = .defaults
        video = .defaults
        document = .defaults
        application = .defaults
        TranslationDisplayStore.shared.reset()
        grantedConsents = []
        lastSyncDate = nil
        sessionGeneration += 1
        refreshing.values.forEach { $0.answer.cancel() }
        refreshing = [:]
        answeredAt = [:]
        snapshot = nil
        gatewayJoinsNothing = false
        announcedCategories = []
        ownWrites = [:]

        syncTasks.values.forEach { $0.cancel() }
        syncTasks.removeAll()
        pendingCategories.removeAll()
        persistPendingCategories()
        // NE PAS vider `cancellables` : il ne porte QUE les abonnements
        // process-lifetime posés une seule fois à l'init (`observeAuth` /
        // `observeForeground`). Les vider au premier logout tuait
        // définitivement le re-fetch des préférences au login suivant et la
        // re-sync au retour foreground.

        for category in PreferenceCategory.allCases {
            UserDefaults.standard.removeObject(forKey: Self.keyPrefix + category.rawValue)
        }
        UserDefaults.standard.removeObject(forKey: Self.lastSyncKey)
        UserDefaults.standard.removeObject(forKey: Self.pendingCategoriesKey)
        UserDefaults.standard.removeObject(forKey: Self.grantedConsentsKey)
        // Purge du miroir App Group (privacy) : un user B sur le même device
        // ne doit pas hériter du gating notifications du user A dans la NSE.
        UserDefaults(suiteName: Self.appGroupSuiteName)?
            .removeObject(forKey: Self.appGroupNotificationPrefsKey)
    }

    public func resetCategory(_ category: PreferenceCategory) async {
        switch category {
        case .privacy: privacy = .defaults; persist(privacy, category: .privacy)
        case .audio: audio = .defaults; persist(audio, category: .audio)
        case .message: message = .defaults; persist(message, category: .message)
        case .notification: notification = .defaults; persist(notification, category: .notification)
        case .video: video = .defaults; persist(video, category: .video)
        case .document: document = .defaults; persist(document, category: .document)
        case .application: application = .defaults; persist(application, category: .application)
        }

        guard isUserAuthenticated else { return }
        try? await service.resetPreferences(category: category)
    }

    // MARK: - Private: Local Persistence

    private func persist<T: Encodable>(_ value: T, category: PreferenceCategory) {
        guard let data = try? encoder.encode(value) else { return }
        UserDefaults.standard.set(data, forKey: Self.keyPrefix + category.rawValue)
        if category == .application { TranslationDisplayStore.shared.adoptAccount(application.translationDisplay) }
        // Miroir App Group : la NSE (process séparé, app tuée) applique les
        // préférences de notification au moment de la livraison — sons, badge,
        // regroupement, DND, toggles par type. Chokepoint unique : couvre les
        // updates locaux, applyRemote et resetCategory.
        if category == .notification {
            UserDefaults(suiteName: Self.appGroupSuiteName)?
                .set(data, forKey: Self.keyPrefix + category.rawValue)
        }
    }

    private static func load<T: Decodable>(_ category: PreferenceCategory) -> T? {
        guard let data = UserDefaults.standard.data(forKey: keyPrefix + category.rawValue) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    private func persistPendingCategories() {
        let rawValues = pendingCategories.map(\.rawValue)
        UserDefaults.standard.set(rawValues, forKey: Self.pendingCategoriesKey)
    }

    /// `internal` (not `private`) — same rationale as `pendingCategories`:
    /// tests need to re-run the EXACT reload logic `init()` uses to
    /// faithfully simulate a relaunch (a private-init singleton cannot be
    /// re-instantiated from a test target).
    static func loadPendingCategories() -> Set<PreferenceCategory>? {
        guard let rawValues = UserDefaults.standard.stringArray(forKey: pendingCategoriesKey) else { return nil }
        return Set(rawValues.compactMap { PreferenceCategory(rawValue: $0) })
    }

    // MARK: - Private: Granted Consents

    private func recordGrantedConsents(_ consents: Set<ConsentPurpose>) {
        grantedConsents = consents
        UserDefaults.standard.set(consents.map(\.rawValue).sorted(), forKey: Self.grantedConsentsKey)
    }

    private static func loadGrantedConsents() -> Set<ConsentPurpose> {
        let rawValues = UserDefaults.standard.stringArray(forKey: grantedConsentsKey) ?? []
        return Set(rawValues.compactMap(ConsentPurpose.init(rawValue:)))
    }

    // MARK: - Private: Debounced Backend Sync

    private func scheduleSyncToBackend(_ category: PreferenceCategory) {
        syncTasks[category]?.cancel()
        syncGenerations[category, default: 0] &+= 1
        pendingCategories.insert(category)
        persistPendingCategories()
        syncTasks[category] = Task {
            guard await cancellableSleep(for: .seconds(1)) else { return }
            await syncCategoryToBackend(category)
        }
    }

    /// Wave 1 Phase C — route preference sync through the offline outbox
    /// so a change made while offline survives an app kill and replays on
    /// reconnect with `X-Client-Mutation-Id` for gateway-side
    /// `MutationLog` dedup. The category body is encoded once at enqueue
    /// time so the dispatcher can route to `PATCH /me/preferences/:cat`
    /// without re-encoding. On enqueue failure (pool not configured at
    /// app boot, transient GRDB error) we fall back to the direct PATCH
    /// path so we don't drop preference changes silently.
    func syncCategoryToBackend(_ category: PreferenceCategory) async {
        // Cleared here (not right after the debounce sleep) so the category
        // stays "pending" — and protected from `applyRemote` server-wins —
        // for the full round trip, including the network/outbox call below.
        //
        // …mais seulement si AUCUN changement plus récent n'a été posé pendant
        // l'aller-retour : celui-là a sa propre synchro en attente, et lever la
        // protection laissait une relecture du serveur (retour au premier plan,
        // reconnexion, écho de ce même envoi) écraser le changement le plus
        // récent — qui partait ensuite au serveur sous sa forme écrasée.
        let generation = syncGenerations[category]
        defer {
            if syncGenerations[category] == generation {
                pendingCategories.remove(category)
                persistPendingCategories()
            }
        }
        guard isUserAuthenticated else { return }
        let cmid = ClientMutationId.generate()
        let body: Data?
        do {
            switch category {
            case .privacy: body = try encoder.encode(privacy)
            case .audio: body = try encoder.encode(audio)
            case .message: body = try encoder.encode(message)
            case .notification: body = try encoder.encode(notification)
            case .video: body = try encoder.encode(video)
            case .document: body = try encoder.encode(document)
            case .application: body = try encoder.encode(application)
            }
        } catch {
            // Encoding a preference struct should never fail in practice,
            // but if it does we cannot enqueue a row referencing a body
            // we can't produce — bail out and rely on the next
            // `fetchFromBackend()` to reconcile.
            return
        }

        guard let encodedBody = body else { return }
        let payload = UpdateSettingsPayload(
            clientMutationId: cmid,
            category: category.rawValue,
            body: encodedBody
        )
        ownWrites[category] = Date()
        do {
            try await OfflineQueue.shared.enqueue(.updateSettings, payload: payload)
            returnToServedValue(ifRefused: cmid, category: category, generation: generation)
            onSettingsMutationEnqueued?()
        } catch {
            // Fall back to the direct PATCH path — outbox enqueue can
            // fail if the pool was never wired (early-boot UI surfaces
            // a preference change before AppDatabase initialises).
            do {
                switch category {
                case .privacy: try await service.patchPreferences(category: .privacy, body: privacy)
                case .audio: try await service.patchPreferences(category: .audio, body: audio)
                case .message: try await service.patchPreferences(category: .message, body: message)
                case .notification: try await service.patchPreferences(category: .notification, body: notification)
                case .video: try await service.patchPreferences(category: .video, body: video)
                case .document: try await service.patchPreferences(category: .document, body: document)
                case .application: try await service.patchPreferences(category: .application, body: application)
                }
            } catch {
                // Sync failure is non-fatal; next fetchFromBackend() will reconcile
                ownWrites[category] = nil
            }
        }
    }

    /// Un réglage que la passerelle refuse pour de bon revient à ce qu'elle sert, au lieu de rester à l'écran sans être
    /// enregistré (#26428) ; un choix plus récent n'est pas touché. La pastille de synchronisation dit l'échec. Seule la
    /// catégorie refusée se relit, même juste après une lecture complète (#26646).
    private func returnToServedValue(ifRefused cmid: String, category: PreferenceCategory, generation: Int?) {
        Task { [weak self] in
            for await outcome in await OfflineQueue.shared.outcomeStream(for: cmid) {
                guard case .exhausted = outcome, let self, self.syncGenerations[category] == generation else { continue }
                self.ownWrites[category] = nil
                self.announcedCategories.insert(category)
                await self.refreshAnnouncedCategories()
            }
        }
    }

    // MARK: - Private: Apply Remote (server wins — except categories pending local sync)

    /// Pure decision: should `category`'s remote value overwrite the local,
    /// in-memory state? Categories with an in-flight/debounced local edit
    /// (`pendingCategories`) keep their local value — "server wins" there
    /// would silently drop the user's own not-yet-confirmed change and then
    /// PATCH the (now overwritten) stale value once the debounce fires.
    /// `nonisolated`: pure Set membership check, no actor-isolated state.
    nonisolated static func shouldApplyRemote(_ category: PreferenceCategory, pendingCategories: Set<PreferenceCategory>) -> Bool {
        !pendingCategories.contains(category)
    }

    /// `only` : les catégories que la réponse porte vraiment ; les autres y sont des défauts, jamais une valeur servie.
    func applyRemote(_ remote: UserPreferences, only served: Set<PreferenceCategory>) {
        let localExtras = collectLocalExtras()
        let withheld = pendingCategories.union(Set(PreferenceCategory.allCases).subtracting(served))

        if Self.shouldApplyRemote(.privacy, pendingCategories: withheld) {
            privacy = replacing(privacy, with: mergeExtras(remote.privacy, localExtras: localExtras[.privacy]), .privacy)
            persist(privacy, category: .privacy)
        }
        if Self.shouldApplyRemote(.audio, pendingCategories: withheld) {
            audio = replacing(audio, with: mergeExtras(remote.audio, localExtras: localExtras[.audio]), .audio)
            persist(audio, category: .audio)
        }
        if Self.shouldApplyRemote(.message, pendingCategories: withheld) {
            message = replacing(message, with: mergeExtras(remote.message, localExtras: localExtras[.message]), .message)
            persist(message, category: .message)
        }
        if Self.shouldApplyRemote(.notification, pendingCategories: withheld) {
            notification = replacing(notification, with: mergeExtras(remote.notification, localExtras: localExtras[.notification]), .notification)
            persist(notification, category: .notification)
        }
        if Self.shouldApplyRemote(.video, pendingCategories: withheld) {
            video = replacing(video, with: mergeExtras(remote.video, localExtras: localExtras[.video]), .video)
            persist(video, category: .video)
        }
        if Self.shouldApplyRemote(.document, pendingCategories: withheld) {
            document = replacing(document, with: mergeExtras(remote.document, localExtras: localExtras[.document]), .document)
            persist(document, category: .document)
        }
        if Self.shouldApplyRemote(.application, pendingCategories: withheld) {
            application = replacing(application, with: mergeExtras(remote.application, localExtras: localExtras[.application]), .application)
            persist(application, category: .application)
        }
    }

    /// Une lecture partie AVANT mon écriture peut rendre l'ancienne valeur : l'écho de cette écriture redevient alors
    /// une raison de relire.
    private func replacing<Value: Equatable>(_ held: Value, with served: Value, _ category: PreferenceCategory) -> Value {
        if served != held { ownWrites[category] = nil }
        return served
    }

    private func collectLocalExtras() -> [PreferenceCategory: [String: CodableValue]] {
        [
            .privacy: privacy.extras,
            .audio: audio.extras,
            .message: message.extras,
            .notification: notification.extras,
            .video: video.extras,
            .document: document.extras,
            .application: application.extras,
        ]
    }

    private func mergeExtras(_ remote: PrivacyPreferences, localExtras: [String: CodableValue]?) -> PrivacyPreferences {
        var merged = remote; merged.extras = localExtras ?? [:]; return merged
    }
    private func mergeExtras(_ remote: AudioPreferences, localExtras: [String: CodableValue]?) -> AudioPreferences {
        var merged = remote; merged.extras = localExtras ?? [:]; return merged
    }
    private func mergeExtras(_ remote: MessagePreferences, localExtras: [String: CodableValue]?) -> MessagePreferences {
        var merged = remote; merged.extras = localExtras ?? [:]; return merged
    }
    private func mergeExtras(_ remote: UserNotificationPreferences, localExtras: [String: CodableValue]?) -> UserNotificationPreferences {
        var merged = remote; merged.extras = localExtras ?? [:]; return merged
    }
    private func mergeExtras(_ remote: VideoPreferences, localExtras: [String: CodableValue]?) -> VideoPreferences {
        var merged = remote; merged.extras = localExtras ?? [:]; return merged
    }
    private func mergeExtras(_ remote: DocumentPreferences, localExtras: [String: CodableValue]?) -> DocumentPreferences {
        var merged = remote; merged.extras = localExtras ?? [:]; return merged
    }
    private func mergeExtras(_ remote: ApplicationPreferences, localExtras: [String: CodableValue]?) -> ApplicationPreferences {
        var merged = remote; merged.extras = localExtras ?? [:]; return merged
    }
}
