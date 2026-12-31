import PushKit
import CallKit
import Combine
import MeeshySDK
import os

nonisolated private let logger = MeeshyLog.logger(.voipPush)
nonisolated private let perfLogger = MeeshyLog.logger(.calls)

/// G4c — injectable seam around the `/users/register-device-token` POST so
/// the failure→retry policy is unit-testable without `APIClient.shared`.
protocol VoIPTokenRegistering {
    func register(_ body: RegisterDeviceTokenRequest) async throws
}

struct APIVoIPTokenRegistrar: VoIPTokenRegistering {
    func register(_ body: RegisterDeviceTokenRequest) async throws {
        let _: APIResponse<[String: AnyCodable]> = try await APIClient.shared.post(
            UsersEndpoint.registerDeviceToken,
            body: body
        )
    }
}

@MainActor
final class VoIPPushManager: NSObject, ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    /// Le partagé offre sa restauration à la sortie de session (#18911) : un
    /// retrait différé sous le jeton d'une session précédente du même compte a pu
    /// effacer la ligne VoIP de la session ouverte.
    static let shared: VoIPPushManager = {
        let manager = VoIPPushManager()
        PushRegistrationRestorers.shared.add { [weak manager] in await manager?.restoreRegistration() }
        return manager
    }()

    private var voipRegistry: PKPushRegistry?
    @Published private(set) var voipToken: String?

    /// Audit P2-CC-4 — bounded ring of recently-reported callIds to dedup
    /// duplicate VoIP push deliveries. PushKit can retry a push if APNs
    /// times out before our ack; two deliveries with the same callId would
    /// produce two `reportNewIncomingCall` with different UUIDs and CallKit
    /// would render two incoming-call cards for the same call.
    ///
    /// A4 — switched from `[String]` to `VoIPDedupRing` (timestamped) so a
    /// jittery network burst of 13+ retries within the dedup TTL no longer
    /// evicts genuine entries and resurfaces phantom cards.
    fileprivate var dedupRing = VoIPDedupRing()

    /// Evicts `callId` from the dedup ring. Called by `CallManager` when a
    /// reported incoming call is torn down because CallKit genuinely refused
    /// the `reportNewIncomingCall` transaction — without this, a legitimate
    /// APNs retry for the same call within the dedup TTL would be silently
    /// phantom-acked instead of re-ringing the callee.
    func clearDedup(callId: String) {
        dedupRing.remove(callId)
    }

    /// Audit P2-CC-1 — pending token to register once the user is logged in.
    /// Without this, a VoIP token delivered before login completes was
    /// silently dropped (`authToken == nil` short-circuit in
    /// `registerTokenWithBackend`) and the device received no VoIP pushes
    /// until the next cold start.
    private var pendingTokenToRegister: String?
    private var authCancellable: AnyCancellable?

    /// Génération de SESSION (#18911, ios-systeme-3) : `unregisterAndClearToken()`
    /// l'avance. Un enregistrement lancé sous une génération antérieure est périmé :
    /// il n'écrit ni cooldown ni jeton « enregistré » que le compte suivant
    /// hériterait, et se fait suivre d'un POST sous la session courante.
    private var sessionGeneration: UInt64 = 0

    /// VoIP tokens are credentials; they no longer live in
    /// UserDefaults. ``KeychainVoIPTokenStore`` writes them to the Keychain
    /// with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` so the NSE can
    /// still read them in background. Inject for tests; the production shared
    /// instance always uses the keychain-backed default.
    private let tokenStore: VoIPTokenStoring

    /// G4c — POST seam + auth probe, injectable for tests. Production uses
    /// `APIClient.shared` for both.
    private let tokenRegistrar: VoIPTokenRegistering
    private let authTokenAvailable: @MainActor () -> Bool
    private let deviceIdentity: @MainActor () -> PushDeviceIdentity
    private let registrationsInFlight: PushRegistrationsInFlight

    /// Cached snapshot of the last registered record so the cooldown check
    /// stays synchronous — the keychain read is performed asynchronously in
    /// `setUp()` and on `forceReregister()`.
    private var lastRegisteredRecord: VoIPTokenRecord?

    override convenience init() {
        self.init(tokenStore: KeychainVoIPTokenStore())
    }

    init(
        tokenStore: VoIPTokenStoring,
        registrar: VoIPTokenRegistering = APIVoIPTokenRegistrar(),
        authTokenAvailable: @escaping @MainActor () -> Bool = { APIClient.shared.authToken != nil },
        deviceIdentity: @escaping @MainActor () -> PushDeviceIdentity = { PushDeviceIdentity.current() },
        registrationsInFlight: PushRegistrationsInFlight = .shared
    ) {
        self.tokenStore = tokenStore
        self.tokenRegistrar = registrar
        self.authTokenAvailable = authTokenAvailable
        self.deviceIdentity = deviceIdentity
        self.registrationsInFlight = registrationsInFlight
        super.init()
        // Audit P2-CC-1 — observe AuthManager.isAuthenticated transitions
        // false→true so a VoIP token that arrived pre-login can be retried.
        authCancellable = AuthManager.shared.$isAuthenticated
            .removeDuplicates()
            .filter { $0 }
            .sink { [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self, let token = self.pendingTokenToRegister else { return }
                    await self.registerTokenWithBackend(token)
                }
            }
        Task { [weak self] in
            // One-shot migration UserDefaults → Keychain (idempotent), then
            // prime the in-memory cooldown snapshot so the first PushKit
            // callback doesn't have to await a keychain read.
            guard let self else { return }
            _ = await self.tokenStore.migrateFromUserDefaultsIfNeeded()
            self.lastRegisteredRecord = await self.tokenStore.read()
        }
    }

    /// Guideline 5 (MIIT) — CallKit must be inactive in China. Apple's PushKit
    /// contract forces `reportNewIncomingCall` (CallKit) on EVERY VoIP push
    /// received, with no way to opt out per-push — the only way to guarantee
    /// CallKit never activates in the background/killed-app state is to never
    /// register for the VoIP push type at all on China-region devices. The
    /// gateway compensates by routing incoming-call pushes to those users via
    /// a standard 'apns' alert instead (see CallEventsHandler.ts).
    nonisolated static func shouldRegisterVoIPPush(isiOSAppOnMac: Bool, regionIdentifier: String?) -> Bool {
        !isiOSAppOnMac && regionIdentifier != "CN"
    }

    func register() {
        // P0-1 — VoIP push is iOS-only: Apple does not deliver PushKit pushes to
        // iOS-app-on-Mac ("Designed for iPad"), and PKPushRegistry on Mac causes
        // silent failures + unexpected CallKit errors. Gate the full registration.
        // Also skipped entirely for China-region devices (Guideline 5 / MIIT —
        // see shouldRegisterVoIPPush above).
        guard Self.shouldRegisterVoIPPush(
            isiOSAppOnMac: ProcessInfo.processInfo.isiOSAppOnMac,
            regionIdentifier: Locale.current.region?.identifier
        ) else {
            logger.info("VoIP push registration skipped (iOS-app-on-Mac or China region)")
            return
        }
        guard voipRegistry == nil else { return }
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        voipRegistry = registry
        logger.info("VoIP push registration started")
    }

    func unregister() {
        voipRegistry?.desiredPushTypes = []
        voipRegistry = nil
        voipToken = nil
        logger.info("VoIP push unregistered")
    }

    /// Full teardown for logout: tears down PushKit AND purges the
    /// keychain-backed registration record + in-memory cooldown snapshot.
    /// `unregister()` alone leaves the persisted token record intact, so a
    /// different user logging in on the same device would inherit the
    /// previous account's VoIP registration until the cooldown naturally
    /// expired — a cross-account privacy leak on shared devices.
    func unregisterAndClearToken() async {
        sessionGeneration &+= 1
        unregister()
        await tokenStore.clear()
        lastRegisteredRecord = nil
        pendingTokenToRegister = nil
        logger.info("VoIP push unregistered and token store cleared (logout)")
    }

    /// Forces a fresh PushKit registration cycle, which delivers a new token
    /// via `pushRegistry(_:didUpdate:for:)`. Use this after a token has been
    /// invalidated (e.g., the leaked-push bug burned tokens, or the gateway
    /// has marked the device row inactive). The gateway upserts by
    /// (userId, token, type) so a new register call reactivates a deactivated
    /// row server-side.
    /// #13 — true when the CURRENT token is unchanged and was registered inside
    /// the cooldown window, so `forceReregister` can skip tearing down + rebuilding
    /// PKPushRegistry (which nils the token and re-delivers it = churn). Returns
    /// false when the token was invalidated (`currentToken == nil`) or went stale,
    /// so a genuine re-registration still proceeds.
    nonisolated static func shouldSkipForceReregister(
        lastRecord: VoIPTokenRecord?,
        currentToken: String?,
        now: Date,
        cooldown: TimeInterval
    ) -> Bool {
        guard let last = lastRecord, last.token == currentToken else { return false }
        return now.timeIntervalSince(last.at) < cooldown
    }

    func forceReregister() {
        // #13 — this used to tear down + rebuild PKPushRegistry UNCONDITIONALLY,
        // bypassing the cooldown dedup that guards the server POST
        // (`registerTokenWithBackend`). On repeated logins/foregrounds within the
        // cooldown that churned PushKit (nil'd the token, re-delivered it) for no
        // gain — the token + gateway row are already active. Skip when the current
        // token is unchanged and fresh; a real invalidation (voipToken == nil) or
        // a stale token still forces a full cycle.
        if Self.shouldSkipForceReregister(
            lastRecord: lastRegisteredRecord,
            currentToken: voipToken,
            now: Date(),
            cooldown: Self.voipRegistrationCooldown
        ) {
            logger.debug("Skipping VoIP force re-register: token registered recently")
            return
        }
        unregister()
        register()
        // G4c — a token whose backend POST failed earlier is parked in
        // `pendingTokenToRegister`. PushKit will usually re-emit the token
        // (triggering a fresh POST), but not on iOS-app-on-Mac / CN where
        // `register()` is gated — retry the parked token explicitly.
        Task { [weak self] in
            await self?.retryPendingTokenRegistration()
        }
        logger.info("VoIP push force re-registration triggered")
    }

    /// La réponse qui vient d'arriver appartient à une session QUITTÉE : la
    /// passerelle garde le dernier POST reçu, et celui du compte courant a pu être
    /// traité avant. Sous une session ouverte, on reposte le jeton PushKit courant
    /// en passant outre le cooldown : le POST du compte courant a pu l'armer avant
    /// que la réponse périmée n'arrive, et c'est précisément lui qu'il faut rejouer.
    private func replayRegistrationUnderCurrentSession() async {
        guard authTokenAvailable(), let current = voipToken else {
            logger.info("Stale VoIP token registration response: no session left to re-register under")
            return
        }
        logger.info("Stale VoIP token registration response: re-registering under the current session")
        await registerTokenWithBackend(current, bypassingCooldown: true)
    }

    /// Reposte le jeton PushKit connu sous la session ouverte, sans cooldown
    /// (#18911) : le retrait différé d'une session précédente du MÊME compte a pu
    /// effacer la ligne VoIP que la passerelle tenait. Sans jeton connu, PushKit le
    /// livrera, et son POST partira alors.
    func restoreRegistration() async {
        guard let token = voipToken else { return }
        logger.info("Restoring the VoIP token registration under the current session")
        await registerTokenWithBackend(token, bypassingCooldown: true)
    }

    /// G4c — retries the backend registration of a token whose POST failed
    /// (network error) or arrived pre-login. No-op when nothing is parked.
    /// Called on foreground (`forceReregister`) and on login (auth sink).
    func retryPendingTokenRegistration() async {
        guard let token = pendingTokenToRegister else { return }
        logger.info("Retrying parked VoIP token registration")
        await registerTokenWithBackend(token)
    }
}

// MARK: - PKPushRegistryDelegate

extension VoIPPushManager: PKPushRegistryDelegate {

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        guard type == .voIP else { return }

        let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        logger.info("VoIP token received: \(token.prefix(8))...")

        Task { @MainActor [weak self] in
            self?.voipToken = token
            await self?.registerTokenWithBackend(token)
        }
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
        guard type == .voIP else {
            completion()
            return
        }

        let data = payload.dictionaryPayload
        // Phase A real-time instrumentation — log the VoIP push arrival
        // BEFORE any validation so we capture even malformed/phantom pushes
        // (the ones that hide bugs in CallKit reporting). Correlate with the
        // gateway-side `perf:push.sendViaAPNS` for VoIP topics.
        let voipReceivedAt = Date()
        let dbgCallId = (data["callId"] as? String) ?? "nil"
        let dbgType = (data["type"] as? String) ?? "nil"
        perfLogger.info("perf:ios.notif.voip-push receivedAt=\(voipReceivedAt.timeIntervalSince1970, privacy: .public) callId=\(dbgCallId, privacy: .public) type=\(dbgType, privacy: .public) payloadKeys=\(data.keys.count, privacy: .public)")

        // Defense-in-depth: validate the payload BEFORE waking the call UI.
        // PushKit requires that we report a call for every received push;
        // failure to do so causes the system to kill the app and revoke the
        // VoIP token. So when the payload is malformed (stale push from the
        // leaked-push window, or unrelated data push misrouted here), report
        // a phantom call and immediately end it.
        let activeUserId = MainActor.assumeIsolated { AuthManager.shared.persistedActiveUserId }
        let decision = VoIPRingDecision.decide(payload: data, activeUserId: activeUserId)

        guard decision == .ring else {
            Self.reportPhantomCall(callId: nil)
            logger.error("VoIP push without valid call payload or account — reporting phantom call (\(decision.logLabel, privacy: .public), type=\(dbgType, privacy: .public))")
            completion()
            return
        }

        let callId = (data["callId"] as? String) ?? UUID().uuidString

        // Audit P2-CC-4 — if we already reported this callId recently,
        // treat the duplicate push as a no-op (just ack PushKit). We still
        // need a phantom-call report to keep PushKit happy when the dedup
        // ring already covers the callId, because PushKit demands a call
        // report per delivery. Use a phantom that ends immediately.
        //
        // The contains-check and insert are performed in a single MainActor
        // block to prevent a check-then-act race if PushKit ever delivers two
        // pushes concurrently on different threads.
        //
        // Reads/writes `self.dedupRing`, not `Self.shared.dedupRing` — this is
        // an instance delegate method and `dedupRing` is instance state
        // (injectable for tests). Going through the singleton here would
        // silently split dedup state across instances the day anything other
        // than `.shared` is ever registered as the PKPushRegistryDelegate.
        let alreadyReported = MainActor.assumeIsolated {
            let seen = self.dedupRing.contains(callId, now: Date())
            if !seen { self.dedupRing.insert(callId, now: Date()) }
            return seen
        }
        if alreadyReported {
            logger.info("VoIP push duplicate detected (callId=\(callId)) — phantom-acking")
            Self.reportPhantomCall(callId: callId)
            completion()
            return
        }

        let callerUserId = data["callerUserId"] as? String ?? ""

        // Conversation (DM) hosting the call, when the push payload carries it.
        // Optional: older gateway builds omit it — the in-call "open
        // conversation" affordance simply hides itself when it is absent.
        let conversationId = (data["conversationId"] as? String).flatMap { $0.isEmpty ? nil : $0 }

        // Backend sends `isVideo` as a string ("true"/"false") because APNs
        // payloads are Record<string,string>, but older builds may still send
        // it as a Bool. Accept both for forward compatibility.
        let isVideo = Self.parseIsVideo(data["isVideo"])

        // Per-user TURN credentials carried in the push payload — required so
        // RTCPeerConnection is built with TURN BEFORE the SDP answer is
        // produced, otherwise NAT-symmetric peers can never connect.
        let iceServers = Self.parseIceServers(data["iceServers"])

        // Resolve caller display name from payload fields (synchronous)
        let payloadName = data["callerName"] as? String
        let payloadUsername = data["callerUsername"] as? String
        let displayName = Self.resolveCallerName(
            callerName: payloadName,
            callerUsername: payloadUsername
        )

        // CallKit affiche déjà le nom de l'app (Meeshy) et l'icône audio/
        // vidéo dans son UI système — y dupliquer "(Meeshy Audio)" /
        // "(Meeshy Vidéo)" alourdit la lockscreen et la Dynamic Island
        // sans rien apporter. On passe le nom du caller seul ; le type de
        // média est porté par CXCallUpdate.hasVideo (cf. CallManager).
        logger.info("VoIP push received: callId=\(callId), caller=\(displayName), isVideo=\(isVideo), iceServers=\(iceServers?.count ?? 0)")
        let groupConversationId = Self.groupConversationToMark(data)
        let recipient = data["recipientUserId"] as? String

        // PushKit delivers this on .main (configured in register()). We are
        // guaranteed to be on the main thread but the function is nonisolated,
        // so we use MainActor.assumeIsolated to bridge into @MainActor context
        // synchronously — no dispatch_sync, no deadlock.
        MainActor.assumeIsolated { CallAddresseeLocks.shared.noteRing(in: conversationId, recipient: recipient, activeUserId: activeUserId) }
        MainActor.assumeIsolated {
            CallManager.shared.incomingRing.reportIncomingVoIPCall(
                callId: callId,
                callerUserId: callerUserId,
                callerName: displayName,
                isVideo: isVideo,
                iceServers: iceServers,
                conversationId: conversationId
            )
            if let groupConversationId {
                GroupCallMeshCoordinator.shared.markGroupConversation(groupConversationId, title: nil)
            }
        }

        // Async: attempt to resolve a better name from the conversations cache
        // and update CallKit if the payload was missing the caller name.
        if payloadName == nil || payloadName?.isEmpty == true {
            Task { @MainActor in
                let cachedName = await Self.resolveCallerNameFromCache(callerUserId: callerUserId)
                guard let cachedName, !cachedName.isEmpty else { return }
                CallManager.shared.incomingRing.updateIncomingCallName(cachedName)
            }
        }

        completion()
    }

    /// PushKit exige un appel signalé par push reçu : un push invalide ou en double se signale en appel fantôme, aussitôt
    /// terminé. Toujours sur `.main` (configuré dans `register()`).
    nonisolated private static func reportPhantomCall(callId: String?) {
        let update = CXCallUpdate()
        update.localizedCallerName = ""
        update.hasVideo = false
        MainActor.assumeIsolated {
            CallManager.shared.incomingRing.reportPhantomVoIPCall(uuid: UUID(), update: update, callId: callId)
        }
    }

    // MARK: - Payload Parsers

    /// `isVideo` voyage en chaîne (`"true"`/`"false"`, APNs ne porte que des
    /// chaînes) ; une passerelle ancienne l'envoie en booléen.
    nonisolated static func parseIsVideo(_ raw: Any?) -> Bool {
        if let flag = raw as? Bool { return flag }
        return (raw as? String)?.lowercased() == "true"
    }

    /// Decode the JSON-encoded `iceServers` field carried by VoIP pushes.
    /// Returns nil when the field is missing, empty, or unparsable — callers
    /// fall back to default STUN servers in that case.
    // Audit P1-15 — `internal` (was `private`) so the unit test bundle can
    // exercise the JSON parsing logic directly without spinning up PushKit.
    nonisolated static func parseIceServers(_ rawJSON: Any?) -> [IceServer]? {
        guard let str = rawJSON as? String, !str.isEmpty,
              let data = str.data(using: .utf8) else { return nil }
        guard let decoded = JSONDecoder().decodeOrLog([SocketIceServer].self, from: data, field: "VoIP ICE servers", logger: Logger.voipPush) else {
            return nil
        }
        // Credential length guard: TURN credentials from a malformed or hostile
        // payload could be arbitrarily long, causing memory pressure or overflow
        // in libwebrtc's auth header construction. Drop any server that exceeds
        // a generous-but-finite bound (1 KB per field). See QualityThresholds.turnCredentialMaxLength.
        return decoded.compactMap { server in
            guard (server.username?.count ?? 0) <= QualityThresholds.turnCredentialMaxLength,
                  (server.credential?.count ?? 0) <= QualityThresholds.turnCredentialMaxLength else {
                logger.error("[VOIP] TURN credential too long — dropping ICE server")
                return nil
            }
            return IceServer(urls: server.urls.asArray, username: server.username, credential: server.credential)
        }
    }

    /// La conversation d'un appel que le push dit de groupe — `isGroup` (une
    /// invitation fait d'un duo un groupe) ou une conversation qui n'est pas
    /// directe. Un appelé réveillé par push ne reçoit jamais `call:initiated` :
    /// sans ce marquage, chaque offre irait au pair principal (#19238).
    nonisolated static func groupConversationToMark(_ data: [AnyHashable: Any]) -> String? {
        guard let conversationId = data["conversationId"] as? String, !conversationId.isEmpty else { return nil }
        let flagged = (data["isGroup"] as? Bool) ?? ((data["isGroup"] as? String)?.lowercased() == "true")
        let notDirect = (data["conversationType"] as? String).map { !$0.isEmpty && $0 != "direct" } ?? false
        return flagged || notDirect ? conversationId : nil
    }

    // MARK: - Caller Name Resolution

    /// Resolve caller name synchronously from payload fields.
    /// Priority: callerName > callerUsername > localized fallback
    /// Audit P1-15 — `internal` (was `private`) for unit-test access.
    nonisolated static func resolveCallerName(callerName: String?, callerUsername: String?) -> String {
        if let name = callerName, !name.isEmpty {
            return name
        }
        if let username = callerUsername, !username.isEmpty {
            return username
        }
        return String(localized: "call.incoming.unknown_caller", defaultValue: "Inconnu", bundle: .main)
    }

    /// Resolve caller name asynchronously from the persisted conversations cache.
    /// Returns the participant's username from a direct conversation matching the caller's user ID.
    nonisolated private static func resolveCallerNameFromCache(callerUserId: String) async -> String? {
        guard !callerUserId.isEmpty else { return nil }
        // CallKit display path: we need whatever name the user already has
        // cached for the conversation (snapshot semantics — kicking a
        // revalidate during an incoming call would only fight with the
        // CallKit deadline).
        let cache = CacheCoordinator.shared
        let result = await cache.conversations.load(for: "list")
        guard let conversations = result.snapshot() else { return nil }
        let match = conversations.first { $0.participantUserId == callerUserId }
        return match?.participantUsername ?? match?.title
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        guard type == .voIP else { return }
        logger.info("VoIP token invalidated — forcing re-registration")
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.voipToken = nil
            self.forceReregister()
        }
    }

    // MARK: - Backend Registration

    static let voipRegistrationCooldown: TimeInterval = 300

    private func registerTokenWithBackend(_ token: String, bypassingCooldown: Bool = false) async {
        // Audit P2-CC-1 — queue the token if auth isn't ready yet, then
        // retry from `authBecameAvailable`. Previously the token was
        // silently dropped and the user received no VoIP pushes until the
        // next cold start.
        guard authTokenAvailable() else {
            pendingTokenToRegister = token
            logger.info("VoIP token received before auth — queued for retry on login")
            return
        }

        // Idempotence: same VoIP token within the cooldown window is a
        // no-op. PushKit re-emits the same token on every `register()` call
        // (`forceReregister` etc.) — without this guard each cycle produced
        // a redundant POST.
        // `??` is an `@autoclosure`-based operator; Swift 6 rejects `await`
        // inside the rhs autoclosure ("'async' call in an autoclosure that
        // does not support concurrency"), so resolve the fallback in an
        // explicit branch.
        let now = Date()
        let last: VoIPTokenRecord?
        if let cached = lastRegisteredRecord {
            last = cached
        } else {
            last = await tokenStore.read()
        }
        if !bypassingCooldown,
           let last,
           last.token == token,
           now.timeIntervalSince(last.at) < Self.voipRegistrationCooldown {
            pendingTokenToRegister = nil
            lastRegisteredRecord = last
            logger.debug("Skipping VoIP token registration: same token registered \(Int(now.timeIntervalSince(last.at)))s ago")
            return
        }

        let body = RegisterDeviceTokenRequest(
            token: token,
            platform: "ios",
            type: "voip",
            apnsEnvironment: PushNotificationManager.apnsEnvironment,
            device: deviceIdentity()
        )

        let generation = sessionGeneration
        do {
            try await registrationsInFlight.track { try await tokenRegistrar.register(body) }
            guard generation == sessionGeneration else {
                await replayRegistrationUnderCurrentSession()
                return
            }
            let record = VoIPTokenRecord(token: token, at: now)
            do {
                try await tokenStore.save(token: token, at: now)
            } catch {
                // Keychain write failure is not fatal — the token is already
                // registered server-side and the in-memory cooldown snapshot
                // (`lastRegisteredRecord`) prevents a duplicate next-cycle POST.
                // Log at error level so Crashlytics captures the OSStatus.
                logger.error("VoIP token keychain save failed (non-fatal): \(error.localizedDescription, privacy: .public)")
            }
            lastRegisteredRecord = record
            pendingTokenToRegister = nil
            logger.info("VoIP token registered with backend (env=\(PushNotificationManager.apnsEnvironment))")
        } catch {
            await handleRegistrationFailure(error, token: token, generation: generation)
        }
    }

    /// G4c — un POST échoué sous la session qui l'a lancé est parqué pour le prochain
    /// déclencheur (premier plan, reconnexion, connexion) : le cooldown n'est armé que par un
    /// succès, donc la reprise n'est jamais avalée. Échoué après un changement de session, il ne
    /// dit rien de ce que la passerelle a fait — son POST a pu être traité après celui de la
    /// session ouverte : rien n'est parqué (la reprise tomberait sous le cooldown de la session
    /// suivante), un POST repart sous la session courante (#18911, audit N1).
    private func handleRegistrationFailure(_ error: Error, token: String, generation: UInt64) async {
        guard generation == sessionGeneration else {
            logger.error("Stale VoIP token registration failed — re-registering under the current session: \(error.localizedDescription)")
            await replayRegistrationUnderCurrentSession()
            return
        }
        pendingTokenToRegister = token
        logger.error("Failed to register VoIP token — parked for retry: \(error.localizedDescription)")
    }
}

// MARK: - Test seams

#if DEBUG
extension VoIPPushManager {
    /// Test-only accessor on the in-memory cooldown snapshot so the
    /// `*Tests` bundle can assert behaviour without poking UserDefaults.
    var debug_lastRegisteredRecord: VoIPTokenRecord? { lastRegisteredRecord }

    /// Test-only mutator used by `VoIPPushManagerTests` to prime the
    /// cooldown without touching the keychain.
    func debug_setLastRegisteredRecord(_ record: VoIPTokenRecord?) {
        lastRegisteredRecord = record
    }

    /// Test-only accessor on the parked token (G4c retry policy).
    var debug_pendingTokenToRegister: String? { pendingTokenToRegister }

    /// Test-only: le jeton que PushKit tient actuellement.
    func debug_setVoIPToken(_ token: String?) {
        voipToken = token
    }

    /// Test-only driver for the private backend registration flow.
    func debug_registerTokenWithBackend(_ token: String) async {
        await registerTokenWithBackend(token)
    }
}
#endif

// MARK: - Logger Extension

private extension Logger {
    nonisolated static let voipPush = MeeshyLog.logger(.voipPush)
}
