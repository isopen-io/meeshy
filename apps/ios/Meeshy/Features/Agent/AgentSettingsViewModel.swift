import Combine
import Foundation
import MeeshySDK

/// « Agent Meeshy », dans les Réglages (#24284) : activer après un accord lu, couper à tout moment, régler, oublier.
///
/// - **Cache d'abord, par compte** : le dernier état connu s'affiche tout de suite, celui de la passerelle le remplace en
///   silence. Une lecture qui a croisé un geste est jetée : elle raconterait l'état d'avant.
/// - **Chaque réponse ne remplace que ce que son geste gouverne.** Un réglage enregistré pendant que la personne coupe
///   l'agent ne doit pas rallumer l'interrupteur.
/// - **Les réglages partent un par un, dans l'ordre** : posés à l'écran au toucher, rendus un par un si la passerelle les
///   refuse. Hors ligne rien ne part, et l'écran le dit.
/// - **Couper gagne toujours**, même pendant une activation qui traîne.
@MainActor
final class AgentSettingsViewModel: ObservableObject {
    nonisolated deinit {}

    enum LoadState: Equatable {
        case loading
        case loaded
        case unavailable
    }

    enum Notice: Equatable {
        case success(String)
        case failure(String)
    }

    @Published private(set) var loadState: LoadState = .loading
    @Published private var served: AgentAssistantState?
    /// Les réglages posés à l'écran que la passerelle n'a pas encore rendus ; le premier est en route.
    @Published private var pendingChanges: [AgentSettingsChange] = []
    /// L'interrupteur demandé, tant que la passerelle n'a pas répondu.
    @Published private(set) var requestedSwitch: Bool?
    @Published private(set) var isForgetting = false
    @Published var isConsentPresented = false

    private let service: AgentAssistantServiceProviding
    private let networkMonitor: any NetworkMonitorProviding
    private let cache: AgentAssistantCache
    private let openConversation: @MainActor (String) -> Void
    private let tell: @MainActor (Notice) -> Void
    private var isSendingChanges = false
    private var switchGesture = 0
    /// Avance à chaque geste, au départ et à l'arrivée : une lecture partie avant ne vaut plus.
    private var revision = 0

    /// Les dépendances viennent de l'écran qui le crée : aucun singleton nommé ici.
    init(
        service: AgentAssistantServiceProviding,
        networkMonitor: any NetworkMonitorProviding,
        cache: AgentAssistantCache,
        openConversation: @escaping @MainActor (String) -> Void,
        tell: @escaping @MainActor (Notice) -> Void
    ) {
        self.service = service
        self.networkMonitor = networkMonitor
        self.cache = cache
        self.openConversation = openConversation
        self.tell = tell
        if let known = cache.read() {
            served = known
            loadState = .loaded
        }
    }

    // MARK: - Ce que l'écran montre

    var state: AgentAssistantState? {
        guard let served else { return nil }
        let settings = pendingChanges.reduce(served.settings) { $0.applying($1) }
        return served.replacing(settings: settings).replacing(granted: requestedSwitch ?? served.granted)
    }

    /// Activer exige un agent qui peut répondre ; couper reste toujours possible.
    var canSwitch: Bool {
        guard let state else { return false }
        return requestedSwitch != false && (state.available || state.granted)
    }

    var canWrite: Bool { state?.granted == true && requestedSwitch == nil && !isForgetting }

    // MARK: - Lire

    func load() async {
        if loadState == .unavailable { loadState = .loading }
        let before = revision
        do {
            let fresh = try await service.state()
            guard before == revision else { return }
            keep(fresh)
        } catch {
            if served == nil { loadState = .unavailable }
        }
    }

    // MARK: - Activer et couper

    /// Le geste sur l'interrupteur : allumer ouvre le texte d'accord, éteindre coupe tout de suite.
    func toggle(_ on: Bool) async {
        guard on != (state?.granted ?? false) else { return }
        guard on else { return await turnOff() }
        isConsentPresented = true
    }

    /// « J'active », sur la version lue à l'écran.
    func acceptConsent() async {
        isConsentPresented = false
        _ = await turnOn()
    }

    /// « Écrire à Meeshy ». Après « Oublier », la conversation n'existe plus : elle se rouvre au passage.
    func write() async {
        guard canWrite else { return }
        if let conversationId = served?.conversationId { return openConversation(conversationId) }
        guard let conversationId = await turnOn() else { return }
        openConversation(conversationId)
    }

    /// Rend la conversation ouverte ; `nil` quand rien n'a été activé ou que la personne a coupé entre-temps.
    private func turnOn() async -> String? {
        guard let version = served?.policyVersion, requestedSwitch == nil, isReachable() else { return nil }
        let gesture = begin(switchingTo: true)
        let outcome = await service.activate(policyVersion: version)
        guard gesture == switchGesture else { return nil }
        end()
        switch outcome {
        case .saved(let fresh):
            keepSwitch(fresh)
            return fresh.conversationId
        case .policyChanged:
            await load()
            tell(.failure(AgentWording.policyChanged))
            isConsentPresented = true
        case .unavailable:
            tell(.failure(AgentWording.notActivated))
            await load()
        case .busy, .tooManyRequests, .failed:
            tell(.failure(AgentWording.refusal(outcome)))
            await load()
        }
        return nil
    }

    private func turnOff() async {
        guard let version = served?.policyVersion, isReachable() else { return }
        let gesture = begin(switchingTo: false)
        var outcome = await service.deactivate(policyVersion: version)
        if outcome == .busy { outcome = await service.deactivate(policyVersion: version) }
        guard gesture == switchGesture else { return }
        end()
        guard case .saved(let fresh) = outcome else {
            tell(.failure(AgentWording.notTurnedOff))
            return await load()
        }
        keepSwitch(fresh)
    }

    private func begin(switchingTo on: Bool) -> Int {
        requestedSwitch = on
        switchGesture += 1
        revision += 1
        return switchGesture
    }

    private func end() {
        requestedSwitch = nil
        revision += 1
    }

    // MARK: - Régler

    func change(_ change: AgentSettingsChange) async {
        guard let settings = state?.settings, settings.applying(change) != settings, isReachable() else { return }
        let sending = isSendingChanges ? Array(pendingChanges.prefix(1)) : []
        let waiting = pendingChanges.dropFirst(sending.count).filter { !$0.concernsSameSetting(as: change) }
        pendingChanges = sending + waiting + [change]
        guard !isSendingChanges else { return }
        isSendingChanges = true
        defer { isSendingChanges = false }
        while let next = pendingChanges.first {
            revision += 1
            let outcome = await service.update(next)
            revision += 1
            pendingChanges.removeFirst()
            if case .saved(let fresh) = outcome, let served {
                keep(served.replacing(settings: fresh.settings))
            } else {
                tell(.failure(AgentWording.refusal(outcome)))
            }
        }
    }

    // MARK: - Oublier

    /// La conversation est supprimée des deux côtés ; l'accord et les réglages restent.
    func forgetExchange() async {
        guard !isForgetting, served?.conversationId != nil, isReachable() else { return }
        isForgetting = true
        revision += 1
        let outcome = await service.forgetExchange()
        revision += 1
        isForgetting = false
        guard case .saved(let fresh) = outcome, let served else {
            tell(.failure(AgentWording.notForgotten))
            return await load()
        }
        keep(served.replacing(conversationId: fresh.conversationId))
        tell(.success(AgentWording.forgotten))
    }

    // MARK: - Tenir l'état

    private func isReachable() -> Bool {
        guard networkMonitor.isOnline else {
            tell(.failure(AgentWording.offline))
            return false
        }
        return true
    }

    /// L'interrupteur, la conversation et la disponibilité viennent de cette réponse ; les réglages, non.
    private func keepSwitch(_ fresh: AgentAssistantState) {
        keep(fresh.replacing(settings: served?.settings ?? fresh.settings))
    }

    private func keep(_ state: AgentAssistantState) {
        served = state
        loadState = .loaded
        cache.write(state)
    }
}

/// Le dernier état connu de l'agent, rangé PAR COMPTE et oublié à la déconnexion : il porte des centres d'intérêt et des
/// sujets à éviter, que le compte suivant de l'appareil n'a pas à lire.
struct AgentAssistantCache {
    private static let prefix = "agentAssistant.lastKnown"
    private let defaults: UserDefaults
    private let key: String?

    init(defaults: UserDefaults = .standard, accountId: String?) {
        self.defaults = defaults
        self.key = accountId.map { "\(Self.prefix):\($0)" }
    }

    func read() -> AgentAssistantState? {
        guard let key, let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(AgentAssistantState.self, from: data)
    }

    func write(_ state: AgentAssistantState) {
        guard let key, let data = try? JSONEncoder().encode(state) else { return }
        defaults.set(data, forKey: key)
    }

    static func purge(_ defaults: UserDefaults = .standard) {
        defaults.dictionaryRepresentation().keys
            .filter { $0.hasPrefix(prefix) }
            .forEach { defaults.removeObject(forKey: $0) }
    }
}
