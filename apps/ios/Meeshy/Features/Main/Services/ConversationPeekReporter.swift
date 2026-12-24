import Combine
import Foundation
import MeeshySDK

/// « Épie la conversation » (#26257), côté ÉMISSION : dit au serveur quelles conversations l'utilisateur REGARDE sans les
/// avoir ouvertes — aperçu d'appui long, bannière tirée vers le bas.
///
/// Sur le modèle de `ConversationViewingReporter` : `peeking:start` quand l'aperçu paraît ET que l'app est au premier
/// plan, redit toutes les `ConversationPeekingTiming.renewal` secondes tant qu'il reste ; `peeking:stop` quand il se
/// ferme ou que l'app passe en arrière-plan. Le serveur oublie tout à la déconnexion : chaque (re)connexion et chaque
/// retour au premier plan redisent ce qui est encore affiché.
///
/// Regarder n'est pas lire : rien ici ne marque lu, ni n'accuse réception.
@MainActor
protocol ConversationPeekReporting: AnyObject, Sendable {
    /// Le contenu de cette conversation vient de paraître dans un aperçu. Compté : deux aperçus d'une même conversation
    /// (deux fenêtres iPad) n'en font qu'un épiage, qui finit avec le dernier.
    func peekBegan(_ conversationId: String)
    func peekEnded(_ conversationId: String)
    func setForeground(_ isForeground: Bool)
}

@MainActor
final class ConversationPeekReporter: ConversationPeekReporting {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au
    // démontage hors d'une tâche. Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = ConversationPeekReporter()

    private let emitter: ConversationPeekingEmitting
    private let isBloodThread: (String) -> Bool
    private var cancellables = Set<AnyCancellable>()
    private var previews: [String: Int] = [:]
    private var announced: Set<String> = []
    private var isForeground: Bool
    private var sharesPresence: Bool
    private var renewalTimer: Timer?

    /// Mêmes entrées que `ConversationViewingReporter` : l'épiage suit les mêmes réglages de présence en conversation, y
    /// compris l'exemption du fil d'un Sang, où le mode fantôme ne s'applique pas.
    init(
        emitter: ConversationPeekingEmitting = ConversationPeekingEmitter.shared,
        connection: AnyPublisher<Bool, Never> = MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        reconnections: AnyPublisher<Void, Never> = MessageSocketManager.shared.didReconnect.eraseToAnyPublisher(),
        isForeground: Bool = true,
        sharesPresence: Bool = UserPreferencesManager.shared.privacy.sharesTrace(.conversationPresence),
        sharing: AnyPublisher<Bool, Never> = UserPreferencesManager.shared.$privacy
            .map { $0.sharesTrace(.conversationPresence) }
            .eraseToAnyPublisher(),
        isBloodThread: @escaping (String) -> Bool = { BloodConversationDirectory.shared.isBloodThread($0) }
    ) {
        self.emitter = emitter
        self.isForeground = isForeground
        self.sharesPresence = sharesPresence
        self.isBloodThread = isBloodThread
        sharing
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] shares in
                self?.setSharesPresence(shares)
            }
            .store(in: &cancellables)
        connection
            .removeDuplicates()
            .filter { $0 }
            .map { _ in () }
            .merge(with: reconnections)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.renew()
            }
            .store(in: &cancellables)
    }

    func peekBegan(_ conversationId: String) {
        guard !conversationId.isEmpty else { return }
        previews[conversationId, default: 0] += 1
        sync()
    }

    func peekEnded(_ conversationId: String) {
        guard let count = previews[conversationId] else { return }
        previews[conversationId] = count > 1 ? count - 1 : nil
        sync()
    }

    func setForeground(_ isForeground: Bool) {
        guard self.isForeground != isForeground else { return }
        self.isForeground = isForeground
        sync()
    }

    /// Mode fantôme (#25125) : couper « Présence dans la conversation » pendant un aperçu éteint 👀 aussitôt.
    func setSharesPresence(_ shares: Bool) {
        guard sharesPresence != shares else { return }
        sharesPresence = shares
        sync()
    }

    /// Redit chaque épiage en cours : sans nouvelle, la passerelle l'éteint.
    func renew() {
        announced.sorted().forEach { emitter.emitPeekingStart(conversationId: $0) }
    }

    private var announceable: Set<String> {
        guard isForeground else { return [] }
        return Set(previews.keys.filter { sharesPresence || isBloodThread($0) })
    }

    private func sync() {
        let next = announceable
        let ended = announced.subtracting(next).sorted()
        let began = next.subtracting(announced).sorted()
        announced = next
        ended.forEach { emitter.emitPeekingStop(conversationId: $0) }
        began.forEach { emitter.emitPeekingStart(conversationId: $0) }
        syncRenewal(restarts: !began.isEmpty)
    }

    /// Mode `.common` : on fait défiler un aperçu sans que le renouvellement s'arrête.
    private func syncRenewal(restarts: Bool) {
        guard !announced.isEmpty else {
            renewalTimer?.invalidate()
            renewalTimer = nil
            return
        }
        guard restarts || renewalTimer == nil else { return }
        renewalTimer?.invalidate()
        let timer = Timer(timeInterval: ConversationPeekingTiming.renewal, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in self?.renew() }
        }
        RunLoop.main.add(timer, forMode: .common)
        renewalTimer = timer
    }
}

// MARK: - Un aperçu à l'écran

/// L'aperçu d'UNE vue : commence et finit son épiage une seule fois, dans l'ordre où la vue le dit. L'aperçu d'un menu
/// natif (iPad) peut être démonté sans `onDisappear` : sa libération finit alors l'épiage.
@MainActor
final class ConversationPeekSession {
    private let current = TeardownBox<String?>(nil)
    private let reporter: ConversationPeekReporting
    private let hidesContent: (String) -> Bool

    init(reporter: ConversationPeekReporting = ConversationPeekReporter.shared,
         hidesContent: @escaping (String) -> Bool = { ConversationLockManager.shared.hidesContent(of: $0) }) {
        self.reporter = reporter
        self.hidesContent = hidesContent
    }

    /// La conversation dont l'aperçu montre le contenu, `nil` quand il n'en montre plus. Sous code, l'aperçu ne montre
    /// rien : il n'y a rien à épier.
    func show(_ conversationId: String?) {
        let next = conversationId.flatMap { hidesContent($0) ? nil : $0 }
        let previous = current.read { $0 }
        guard next != previous else { return }
        current.update { $0 = next }
        if let previous { reporter.peekEnded(previous) }
        if let next { reporter.peekBegan(next) }
    }

    nonisolated deinit {
        let reporter = self.reporter
        current.releaseNow { shown in
            guard let shown else { return }
            Task { @MainActor in reporter.peekEnded(shown) }
        }
    }
}
