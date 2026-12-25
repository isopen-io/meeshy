import Combine
import Foundation
import os

/// Une fermeture de session que le serveur n'a pas encore reçue (#18942).
///
/// Une déconnexion faite hors ligne (métro, mode avion), ou une app tuée ou suspendue
/// pendant la sortie, laissait les jetons push de l'appareil et la session ouverts à la
/// passerelle : les bannières du compte quitté revenaient avec le réseau. La fermeture est
/// donc inscrite au trousseau AVANT de partir, et rejouée au lancement et au retour du réseau
/// jusqu'à ce que le serveur l'accuse (ou refuse le jeton, ce qui dit la session déjà close).
struct PendingSessionClosure: Codable, Equatable, Sendable {
    let userId: String
    let token: String
    let deviceId: String?
    let recordedAt: Date
    /// #21244 — le serveur qui a émis `token`, le seul vers lequel la
    /// fermeture part, quel que soit l'environnement courant au rejeu.
    var serverOrigin: String? = nil

    /// Une fermeture écrite avant #21244 n'a pas d'origine : la build qui l'a
    /// écrite ne parlait qu'à la production, elle n'est rejouée que là.
    var issuingOrigin: String {
        serverOrigin ?? MeeshyConfig.ServerEnvironment.production.origin
    }

    enum Replay: Equatable, Sendable {
        /// Le jeton est celui de la session ouverte ici : la sortie n'a jamais abouti en local.
        case drop
        /// Le même compte a rouvert une session : retirer `{ userId, deviceId }` effacerait ses
        /// jetons. Seule l'ancienne session se ferme, et la nouvelle reposte les siens.
        case closeOnly
        /// Rien ne s'y oppose : les jetons de l'appareil partent, puis la session se ferme.
        case closeAndRelease
    }

    func replay(activeUserId: String?, authToken: String?) -> Replay {
        if authToken == token { return .drop }
        let reopened = AuthServerLogout.isSessionReopened(
            activeUserId: activeUserId, authToken: authToken, leavingUserId: userId, leavingToken: token
        )
        return reopened ? .closeOnly : .closeAndRelease
    }
}

/// Les fermetures en attente, au trousseau : elles portent un jeton.
struct PendingSessionClosures: Sendable {
    static let key = "meeshy_pending_session_closures"

    let keychain: any KeychainStoring

    func all() -> [PendingSessionClosure] {
        guard let raw = keychain.load(forKey: Self.key, account: nil),
              let closures = try? JSONDecoder().decode([PendingSessionClosure].self, from: Data(raw.utf8)) else {
            return []
        }
        return closures
    }

    func record(_ closure: PendingSessionClosure) {
        write(all().filter { $0.token != closure.token } + [closure])
    }

    func clear(token: String) {
        let remaining = all().filter { $0.token != token }
        guard remaining.count != all().count else { return }
        write(remaining)
    }

    private func write(_ closures: [PendingSessionClosure]) {
        guard !closures.isEmpty else {
            keychain.delete(forKey: Self.key, account: nil)
            return
        }
        guard let data = try? JSONEncoder().encode(closures), let raw = String(data: data, encoding: .utf8) else { return }
        do {
            try keychain.save(raw, forKey: Self.key, account: nil)
        } catch {
            Logger.auth.error("Failed to persist the pending session closure: \(error.localizedDescription, privacy: .public)")
        }
    }
}

/// La sortie d'un compte, commencée AVANT les crochets de fin de session (#18942, N3) : la
/// fermeture est inscrite au trousseau et la tâche d'arrière-plan prise tout de suite, pour
/// qu'une app suspendue ou tuée pendant les crochets laisse de quoi rejouer.
@MainActor
final class SessionEnd {
    /// Ce qui part sous le jeton du compte qui sort, avant qu'il ne s'efface : la fermeture et ses crochets quand la
    /// session finit, les seuls crochets de `suspending` quand elle est gardée (#23677).
    static func runHooks(endingIt: Bool, of manager: AuthManager, leavingUserId: String, token: String?) async {
        guard endingIt else { return await SessionEndingHooks.suspending.runAll() }
        let sessionEnd = token.map { SessionEnd(of: manager, leavingUserId: leavingUserId, token: $0) }
        await SessionEndingHooks.shared.runAll()
        guard let sessionEnd else {
            Logger.auth.warning("logout(): no authToken snapshot available — skipping server-side logout call")
            return
        }
        Task { await sessionEnd.run() }
    }

    private weak var manager: AuthManager?
    private let leavingUserId: String
    private let token: String
    /// Capturée à la sortie : changer de compte applique l'environnement du
    /// suivant pendant que celle-ci attend encore le serveur (#21244).
    private let serverOrigin: String
    private let lease: BackgroundTaskLease

    init(of manager: AuthManager, leavingUserId: String, token: String, backgroundTasks: any BackgroundTaskProviding = UIApplicationBackgroundTaskProvider()) {
        self.manager = manager
        self.leavingUserId = leavingUserId
        self.token = token
        self.serverOrigin = MeeshyConfig.shared.serverOrigin
        self.lease = BackgroundTaskLease(provider: backgroundTasks)
        lease.begin(named: "meeshy.session-end")
        AuthServerLogout.recordPendingClosure(
            userId: leavingUserId, token: token, serverOrigin: serverOrigin, keychain: manager.keychain)
    }

    nonisolated deinit {}

    func run() async {
        defer { lease.end() }
        guard let manager else { return }
        await AuthServerLogout.endSession(of: manager, leavingUserId: leavingUserId, token: token, serverOrigin: serverOrigin)
    }
}

/// Le rejeu des fermetures en attente, au lancement et au retour du réseau (#18942).
public enum PendingSessionClosureReplay {
    @MainActor private static var reconnection: Task<Void, Never>?

    /// Rejoue maintenant, puis à chaque retour du réseau. Idempotent.
    @MainActor
    public static func start(manager: AuthManager = .shared, network: any NetworkMonitorProviding = NetworkMonitor.shared) {
        Task { await replayNow(manager: manager) }
        guard reconnection == nil else { return }
        reconnection = Task { @MainActor [weak manager] in
            for await _ in networkReturns(of: network) {
                guard let manager else { return }
                await replayNow(manager: manager)
            }
        }
    }

    /// Chaque retour du réseau. Le filtre est appelé sur la file du `debounce`
    /// (utilitaire) : il ne doit hériter d'AUCUNE isolation, sans quoi Swift 6
    /// tue l'app au premier retour du réseau.
    nonisolated static func networkReturns(of network: any NetworkMonitorProviding) -> AsyncPublisher<Publishers.Filter<AnyPublisher<Bool, Never>>> {
        network.isOfflinePublisher.filter { @Sendable offline in !offline }.values
    }

    @MainActor
    static func replayNow(manager: AuthManager) async {
        await AuthServerLogout.replayPending(
            using: manager.authService,
            keychain: manager.keychain,
            currentSession: { [weak manager] in (manager?.persistedActiveUserId, APIClient.shared.authToken) },
            restoreRegistrations: {
                await PushNotificationManager.shared.restoreRegistration()
                await PushRegistrationRestorers.shared.restoreAll()
            }
        )
    }
}

extension AuthServerLogout {
    /// Les jetons dont une fermeture est en cours dans ce processus : un rejeu ne la double pas.
    @MainActor private static var closingTokens: Set<String> = []

    @MainActor
    static func recordPendingClosure(
        userId: String, token: String, serverOrigin: String = MeeshyConfig.shared.serverOrigin, keychain: any KeychainStoring
    ) {
        PendingSessionClosures(keychain: keychain).record(PendingSessionClosure(
            userId: userId,
            token: token,
            deviceId: PushDeviceIdentity.current(keychain: keychain).deviceId,
            recordedAt: Date(),
            serverOrigin: serverOrigin
        ))
    }

    /// Tient `token` pour fermé dans ce processus le temps de `work`. `false` : une autre
    /// fermeture du même jeton est déjà en vol.
    @MainActor
    static func closingExclusively(_ token: String, _ work: () async -> Void) async -> Bool {
        guard closingTokens.insert(token).inserted else { return false }
        defer { closingTokens.remove(token) }
        await work()
        return true
    }

    /// Rejoue chaque fermeture en attente vers le serveur qui a émis son jeton (#21244), et
    /// l'efface quand ce serveur l'a accusée ou a refusé son jeton. Hors ligne, elle reste
    /// pour le prochain retour du réseau.
    @MainActor
    static func replayPending(
        using authService: AuthServiceProviding,
        keychain: any KeychainStoring,
        currentSession: @escaping @MainActor @Sendable () -> (activeUserId: String?, authToken: String?),
        restoreRegistrations: @escaping @MainActor @Sendable () async -> Void,
        delays: [TimeInterval] = defaultDelays
    ) async {
        let store = PendingSessionClosures(keychain: keychain)
        for closure in store.all() {
            let origin = closure.issuingOrigin
            _ = await closingExclusively(closure.token) {
                let session = currentSession()
                let settled: Bool
                switch closure.replay(activeUserId: session.activeUserId, authToken: session.authToken) {
                case .drop:
                    settled = true
                case .closeOnly:
                    await restoreRegistrations()
                    settled = await run(token: closure.token, using: authService, serverOrigin: origin, delays: delays)
                case .closeAndRelease:
                    let device = closure.deviceId.map { deviceId in
                        PushDeviceRelease(
                            deviceId: deviceId,
                            sessionReopened: {
                                let now = currentSession()
                                return isSessionReopened(activeUserId: now.activeUserId, authToken: now.authToken,
                                                         leavingUserId: closure.userId, leavingToken: closure.token)
                            },
                            restoreRegistrations: restoreRegistrations
                        )
                    }
                    settled = await run(
                        token: closure.token, using: authService, unregisteringPushDevice: device,
                        serverOrigin: origin, delays: delays)
                }
                if settled { store.clear(token: closure.token) }
            }
        }
    }
}
