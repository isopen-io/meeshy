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
    private var syncTasks: [PreferenceCategory: Task<Void, Never>] = [:]
    /// Avance à chaque changement local d'une catégorie (`scheduleSyncToBackend`).
    private var syncGenerations: [PreferenceCategory: Int] = [:]
    private var cancellables = Set<AnyCancellable>()
    private let refreshLane = OrderedEventLane()

    /// Ce qu'une relecture demande au serveur, chacun avec sa fraîcheur : l'échec de l'un ne passe pas pour une réponse.
    enum BackendRead {
        case preferences, consents, translationRules
    }

    private struct InFlight {
        let number: Int
        let answer: Task<Bool, Never>
    }

    /// Les lectures en vol : premier plan, reconnexion et Réglages les attendent au lieu d'en lancer d'autres (#26646).
    private var refreshing: [BackendRead: InFlight] = [:] {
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
    private var sessionGeneration = 0
    /// Les catégories qu'une diffusion vient d'annoncer et qui restent à relire.
    private var announcedCategories: Set<PreferenceCategory> = []
    /// Mes écritures dont l'écho est attendu, avec l'heure de leur départ.
    private var ownWrites: [PreferenceCategory: Date] = [:]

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

    private var isUserAuthenticated: Bool {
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
    private static let minSyncInterval: TimeInterval = 5 * 60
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

    private func refresh(preferencesWithin: TimeInterval, unannouncedWithin: TimeInterval) async -> Bool {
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
    private func syncCategoryToBackend(_ category: PreferenceCategory) async {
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
    private func applyRemote(_ remote: UserPreferences, only served: Set<PreferenceCategory>) {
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

    // MARK: - Orphaned Pending Sync Resume (cold boot / gateway delivery)

    /// Re-attempts delivery, WITHOUT the 1s debounce, for every category
    /// still marked pending from a PREVIOUS process. `scheduleSyncToBackend`'s
    /// debounce `Task` may never have had the chance to fire before the app
    /// was killed (the user toggles a preference then immediately
    /// backgrounds/kills the app) — in that window the new value AND the
    /// pending flag are already durably persisted synchronously
    /// (`persist`/`persistPendingCategories`), but NOTHING was ever written
    /// to the outbox. Without this, such a category would sit "pending"
    /// forever: permanently blocking `applyRemote` for it (never letting a
    /// legitimate future remote change apply) while the mutation itself
    /// never actually reaches the gateway — the originally reported
    /// symptom ("le PATCH n'a jamais atteint le gateway").
    ///
    /// Wired from `observeAuth()`'s became-authenticated transition, which
    /// is guaranteed-authenticated — unlike calling this from `init()`
    /// directly, where session restoration may still be in flight and the
    /// `isUserAuthenticated` guard inside `syncCategoryToBackend` would
    /// silently clear the pending flag without ever attempting delivery.
    /// `internal` (not `private`) so tests can invoke it directly to
    /// simulate a relaunch without re-instantiating the singleton.
    func resumeOrphanedPendingSyncs(_ categories: Set<PreferenceCategory>) async {
        for category in categories {
            syncTasks[category]?.cancel()
            await syncCategoryToBackend(category)
        }
    }

    // MARK: - Private: Observers

    private func observeAuth() {
        AuthManager.shared.$isAuthenticated
            .dropFirst()
            .removeDuplicates()
            .filter { $0 }
            .map { _ in () }
            .relay(through: refreshLane) { [weak self] _ in await self?.refreshAfterSignIn() }
            .store(in: &cancellables)
    }

    private func refreshAfterSignIn() async {
        await resumeOrphanedPendingSyncs(pendingCategories)
        await fetchFromBackend()
    }

    private func observeForeground() {
        let socket = MessageSocketManager.shared
        observeForeground(
            NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification).map { _ in () }.eraseToAnyPublisher(),
            reconnections: socket.didReconnect.eraseToAnyPublisher(),
            isConnected: { socket.isConnected }
        )
    }

    /// `internal` : même couture que `observeSocketReconnection(_:)`.
    /// Socket coupé, ce retour attend sa reconnexion : une lecture partie avant elle serait à refaire
    /// (`ForegroundReadTiming`).
    func observeForeground(
        _ returns: AnyPublisher<Void, Never>,
        reconnections: AnyPublisher<Void, Never> = Empty().eraseToAnyPublisher(),
        isConnected: @escaping () -> Bool = { true }
    ) {
        returns
            .map { ForegroundReadTiming.ready(isConnected: isConnected(), reconnections: reconnections) }
            .switchToLatest()
            .relay(through: refreshLane) { [weak self] _ in await self?.refreshWhatAged() }
            .store(in: &cancellables)
    }

    /// Chaque lecture à SON âge : une reconnexion ne rajeunit que les préférences, et un échec n'a pas d'âge. Un retour
    /// sans reconnexion (appel en cours) relit donc les accords et les paires dont la fenêtre est passée, eux seuls.
    private func refreshWhatAged() async {
        _ = await refresh(preferencesWithin: Self.minSyncInterval, unannouncedWithin: Self.unannouncedFreshness)
    }

    // MARK: - Private: Remote broadcast (troisième déclencheur)

    /// Le déclencheur VIF, à côté des deux déclencheurs de CYCLE DE VIE
    /// ci-dessus. Les deux répondent à des questions différentes, et aucun ne
    /// couvre l'autre :
    ///
    /// - `observeAuth` / `observeForeground` rattrapent ce qu'on a MANQUÉ
    ///   pendant qu'on était absent — mais ils ne se déclenchent que quand
    ///   l'app change d'état ;
    /// - une diffusion dit qu'un réglage VIENT de changer ailleurs, pendant
    ///   qu'on est là. Sans elle, un utilisateur qui coupe ses notifications
    ///   depuis le web garde un iPhone qui sonne selon l'ancienne règle tant
    ///   qu'il ne quitte pas puis ne rouvre pas l'app. Le bloc `notification` est miroité dans l'App Group que lit
    ///   `NSEPreferencesGate` (`appGroupNotificationPrefsKey`), donc « périmé »
    ///   s'entend littéralement.
    ///
    /// L'événement ne PORTE aucune valeur (le gateway émet `{ userId,
    /// category }`, cf. `preferences-broadcast.ts`) : c'est une INVALIDATION,
    /// donc le geste est une relecture de la catégorie NOMMÉE, et d'elle seule
    /// (#26646), sous la même garde d'authentification et le même veto
    /// `pendingCategories` que la relecture complète. Elle n'est jamais absorbée
    /// par une lecture qui vient d'aboutir : elle annonce un état plus récent.
    /// L'écho que le gateway renvoie à l'appareil ÉMETTEUR ne relit rien.
    private func observeRemotePreferenceBroadcast() {
        observeRemotePreferenceBroadcast(
            MessageSocketManager.shared.userPreferencesUpdated.eraseToAnyPublisher()
        )
    }

    /// `internal` : seam d'injection pour les tests, qui poussent leur propre
    /// sujet plutôt que le publisher du socket partagé — même couture que
    /// `service` / `isAuthenticatedOverride`.
    func observeRemotePreferenceBroadcast(
        _ publisher: AnyPublisher<UserPreferencesUpdatedEvent, Never>
    ) {
        Self.categories(namedBy: publisher)
            .receive(on: DispatchQueue.main)
            .filter { [weak self] category in self?.noteAnnounced(category) ?? false }
            // La remise à zéro globale (`DELETE /me/preferences`) émet UNE FOIS
            // PAR CATÉGORIE effacée — sept événements pour un geste. La fenêtre
            // les réunit en une relecture, et garantit en prime que le `GET`
            // part APRÈS le dernier événement de la rafale.
            .debounce(for: .seconds(Self.remoteRefreshCoalescingWindow), scheduler: DispatchQueue.main)
            .map { _ in () }
            .relay(through: refreshLane) { [weak self] _ in await self?.refreshAnnouncedCategories() }
            .store(in: &cancellables)
    }

    /// Le socket publie sur SON fil : cette étape n'hérite d'aucune isolation.
    private nonisolated static func categories(
        namedBy events: AnyPublisher<UserPreferencesUpdatedEvent, Never>
    ) -> AnyPublisher<PreferenceCategory, Never> {
        events
            .filter { namesUserLevelCategory($0) }
            .compactMap { PreferenceCategory(rawValue: $0.category) }
            .eraseToAnyPublisher()
    }

    /// `false` pour l'écho de ma propre écriture : l'appareil tient déjà ce qu'il vient d'envoyer. UN écho par écriture,
    /// donc un changement fait ailleurs au même moment se relit. Une relecture complète en vol a pu lire le serveur AVANT
    /// cette écriture et la défaire en aboutissant : l'écho relit alors.
    private func noteAnnounced(_ category: PreferenceCategory) -> Bool {
        let sentAt = ownWrites.removeValue(forKey: category)
        if let sentAt, refreshing[.preferences] == nil, Date().timeIntervalSince(sentAt) < Self.ownEchoWindow { return false }
        announcedCategories.insert(category)
        return true
    }

    private func refreshAnnouncedCategories() async {
        // Une relecture complète partie avant l'annonce ne doit pas s'appliquer après elle.
        _ = await refreshing[.preferences]?.answer.value
        let announced = announcedCategories
        announcedCategories = []
        guard !announced.isEmpty, isUserAuthenticated else { return }
        let generation = sessionGeneration
        guard let served = try? await service.getPreferences(announced), generation == sessionGeneration else { return }
        applyRemote(served, only: announced)
    }

    // MARK: - Private: Socket reconnection (quatrième déclencheur — PÉRENNE)

    /// Le second déclencheur PÉRENNE, à côté des deux déclencheurs de CYCLE DE
    /// VIE (`observeAuth` / `observeForeground`) et du déclencheur VIF
    /// (`observeRemotePreferenceBroadcast`) — à parité d'Android (#4197,
    /// `PreferencesSyncCoordinator`) et du web (#4209,
    /// `startMirroredPreferenceRehydration`).
    ///
    /// Une diffusion n'atteint que les appareils PRÉSENTS pour l'entendre, et
    /// rien ne la rejoue à la reconnexion : un abonnement enregistre un écouteur,
    /// il ne demande pas d'arriéré (leçon 310). Quand le socket tombe puis se
    /// reconnecte alors que l'app reste au PREMIER PLAN — redéploiement gateway,
    /// bascule WiFi↔cellulaire, coupure transitoire —, aucun changement de cycle
    /// de vie ne se produit : `observeAuth`/`observeForeground` ne fire pas, et
    /// le bloc reste périmé jusqu'au prochain aller-retour d'app ou à une
    /// nouvelle diffusion. La reconnexion est le déclencheur qui manquait.
    ///
    /// `didReconnect` ne fire qu'après une reconnexion RÉELLE (garde
    /// `hadPreviousConnection` côté `MessageSocketManager`) : pas de relecture au
    /// premier connect (couvert par `observeAuth`/`initialize`), pas sur un état
    /// `CONNECTED` qui se répète. Une reconnexion est la PREUVE d'une fenêtre
    /// pendant laquelle une annonce a pu être manquée — comme la diffusion. Seule
    /// une lecture aboutie à l'instant (`refreshFreshness`) la dispense de relire.
    /// Accords et paires de langues n'ont pas d'annonce à manquer : ils gardent
    /// leur fenêtre (`unannouncedFreshness`), et la reconnexion coûte une requête.
    ///
    /// `fetchFromBackend()` est réutilisé tel quel : il porte déjà la garde
    /// d'authentification, le veto `pendingCategories` (via `applyRemote`, qui
    /// protège un geste local en vol que l'outbox draine encore au moment de la
    /// reconnexion) et la politique « un échec réseau ne remet rien à zéro ».
    private func observeSocketReconnection() {
        observeSocketReconnection(
            MessageSocketManager.shared.didReconnect.eraseToAnyPublisher()
        )
    }

    /// `internal` : seam d'injection pour les tests, qui poussent leur propre
    /// sujet plutôt que le publisher du socket partagé — même couture que
    /// `observeRemotePreferenceBroadcast(_:)`.
    func observeSocketReconnection(_ publisher: AnyPublisher<Void, Never>) {
        publisher
            // `didReconnect` peut être émis depuis un thread de rappel socket ;
            // on livre le sink sur le main, comme le fait `.debounce(scheduler:)`
            // du déclencheur de diffusion.
            .receive(on: DispatchQueue.main)
            .relay(through: refreshLane) { [weak self] _ in await self?.fetchFromBackend() }
            .store(in: &cancellables)
    }

    /// Décision pure : cet événement annonce-t-il une catégorie USER-LEVEL ?
    ///
    /// `user:preferences-updated` est une UNION de trois scopes (catégorie,
    /// conversation, communauté) sur un seul nom d'événement. Une relecture
    /// des sept blocs user-level ne doit répondre qu'au premier : sans ce
    /// filtre, chaque épinglage ou sourdine venu d'un autre appareil coûterait
    /// un `GET /me/preferences` complet.
    ///
    /// Deux conditions, et la seconde n'est pas redondante. Le scope
    /// conversation est déjà routé vers un publisher SÉPARÉ
    /// (`userPreferencesConversationUpdated`) par le discriminant du décodeur,
    /// donc `conversationId` est toujours `nil` ici EN PRODUCTION — mais un
    /// `category` hors des sept noms gelés reste possible (charge fabriquée,
    /// gateway plus récent, scope à venir), et une catégorie inconnue n'est
    /// pas une raison de relire. On exige donc que le nom TOMBE dans
    /// `PreferenceCategory` plutôt que de faire confiance à l'absence d'un
    /// champ voisin.
    ///
    /// `nonisolated` : lecture de deux champs immuables, aucun état isolé.
    nonisolated static func namesUserLevelCategory(_ event: UserPreferencesUpdatedEvent) -> Bool {
        event.conversationId == nil && PreferenceCategory(rawValue: event.category) != nil
    }
}
