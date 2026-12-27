import Combine
import Foundation
import MeeshySDK
import UIKit

/// LE MODE DE DÉPLACEMENT SUR iOS (#18742, TEL-06) — pour toute la durée de l'app, les deux rôles :
///
/// - **le Sang** : `motion:updated` / `motion:cleared` tiennent l'état cache-first (`MotionStateStore`), rattrapé par
///   l'instantané à chaque socket accrochée. Aucun push, aucune annonce, aucune notification : changer de mode n'est
///   pas un événement ;
/// - **l'émetteur** : seulement si le partage global est actif ET qu'au moins un Sang l'a reçu de moi
///   (`MotionSharingStore.collects`), le téléphone lit l'activité (CoreMotion) ; `MotionReporter` rapporte le mode
///   confirmé et le rappelle avant son expiration. Sinon, rien n'est lu ni envoyé, et ce qui avait été lu s'oublie.
///
/// Le serveur a déjà jugé (cercle, accords) : ce centre ne rejuge rien. Mon propre état n'est jamais rangé comme celui
/// d'un autre. Tout passe par UNE file ordonnée : un événement reçu pendant le rattrapage s'applique après lui.
@MainActor
final class MotionCenter {

    let store: MotionStateStore
    let sharing: MotionSharingStore
    let reporter: MotionReporter

    private let service: MotionServiceProviding
    private let states: CircleStateSource<MotionState>
    private let source: DeviceMotionSourcing
    private let viewerId: () -> String?
    private let now: () -> Date
    private let lane = OrderedEventLane()
    private let readings = PassthroughSubject<MotionReading, Never>()
    private var account: String?
    /// Avance à chaque changement de compte : une lecture partie sous un compte ne s'applique jamais à un autre.
    private var accountGeneration = 0
    private var consentFreshness = OwnConsentFreshness()
    private let cacheOwner: MotionCacheOwnerStoring
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: MotionStateStore,
        sharing: MotionSharingStore,
        service: MotionServiceProviding,
        source: DeviceMotionSourcing,
        viewerId: @escaping () -> String?,
        now: @escaping () -> Date = { Date() },
        updatedEvents: AnyPublisher<MotionUpdated, Never> = MotionEvents.updated,
        clearedEvents: AnyPublisher<MotionCleared, Never> = MotionEvents.cleared,
        connected: AnyPublisher<Bool, Never>,
        becameActive: AnyPublisher<Void, Never>,
        ticks: AnyPublisher<Void, Never>,
        cacheOwner: MotionCacheOwnerStoring = UserDefaultsMotionCacheOwner(),
        states: CircleStateSource<MotionState>? = nil
    ) {
        self.store = store
        self.sharing = sharing
        self.service = service
        self.states = states ?? .unit { try await service.snapshot() }
        self.source = source
        self.viewerId = viewerId
        self.now = now
        self.cacheOwner = cacheOwner
        self.reporter = MotionReporter(service: service)
        let lane = self.lane
        updatedEvents
            .relay(through: lane) { [weak self] event in await self?.receive(event) }
            .store(in: &cancellables)
        clearedEvents
            .relay(through: lane) { [weak self] event in await self?.receive(event) }
            .store(in: &cancellables)
        connected
            .removeDuplicates()
            .filter { $0 }
            .relay(through: lane) { [weak self] _ in await self?.reconnected() }
            .store(in: &cancellables)
        readings
            .relay(through: lane) { [weak self] reading in await self?.observe(reading) }
            .store(in: &cancellables)
        becameActive.merge(with: ticks)
            .relay(through: lane) { [weak self] _ in await self?.remind() }
            .store(in: &cancellables)
        sharing.$sharingEnabled.combineLatest(sharing.$openedPeers)
            .map { enabled, peers in enabled == true && !peers.isEmpty }
            .removeDuplicates()
            .sink { [weak self] collects in self?.collectionChanged(collects) }
            .store(in: &cancellables)
        self.states.opened
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    // MARK: - Le Sang

    func receive(_ event: MotionUpdated) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
    }

    func receive(_ event: MotionCleared) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
    }

    /// Le rattrapage à chaque socket accrochée : l'instantané fait foi — pour le compte qui l'a demandé, et lui seul.
    func catchUp() async {
        let generation = accountGeneration
        let viewer = viewerId()
        guard let items = try? await states.read(), generation == accountGeneration, viewer == viewerId() else { return }
        store.reconcile(with: items.filter { $0.userId != viewer })
    }

    // MARK: - L'émetteur

    /// La coupure globale relue : à l'ouverture d'une session et à chaque socket accrochée.
    func refreshSharing() async {
        let generation = accountGeneration
        guard viewerId() != nil, let served = try? await service.emitterSettings(), generation == accountGeneration else { return }
        consentFreshness.noteRead(at: now())
        sharing.setSharing(served.sharingEnabled)
    }

    /// Un relevé de l'appareil, seulement pendant la collecte.
    func observe(_ reading: MotionReading) async {
        guard collects else { return }
        await reporter.observe(reading.observation, now: now())
    }

    /// Le retour au premier plan et le battement périodique : le rappel d'un mode qui dure, ou l'envoi qui avait échoué.
    func remind() async {
        guard collects else { return }
        await reporter.flush(now: now())
    }

    private var collects: Bool { viewerId() != nil && sharing.collects }

    private func reconnected() async {
        await catchUp()
        if consentFreshness.isStale(at: now()) { await refreshSharing() }
        await remind()
    }

    /// La collecte s'ouvre : la lecture commence (et, la première fois, iOS demande l'autorisation). Elle se ferme :
    /// la lecture s'arrête et rien de ce qu'elle a vu ne reste.
    private func collectionChanged(_ collects: Bool) {
        guard collects else {
            source.end()
            reporter.reset()
            return
        }
        let readings = self.readings
        source.begin { reading in readings.send(reading) }
    }

    // MARK: - Le compte

    /// Le compte change. La déconnexion et le passage à un AUTRE compte oublient l'état des autres, la coupure lue, le
    /// relevé des Sangs ouverts et le dernier mode ; le premier compte du lancement ne garde le cache (cache d'abord)
    /// que s'il en est le PROPRIÉTAIRE. Une session ouverte relit la coupure globale.
    func accountChanged(to userId: String?) {
        let previous = account
        account = userId
        guard previous != userId else { return }
        accountGeneration += 1
        consentFreshness.forget()
        let forgets = userId == nil || previous != nil || cacheOwner.owner != userId
        sharing.reset(forgetPeers: forgets)
        reporter.reset()
        if forgets { store.reset() }
        cacheOwner.owner = userId
        guard userId != nil else { return }
        lane.submit { [weak self] in
            await self?.refreshSharing()
        }
    }

    /// Attend que la file ait tout joué — pour qu'un témoin lise un état arrêté.
    func settle() async {
        await lane.barrier()
    }
}

extension MotionCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = MotionCenter(
        store: .shared,
        sharing: .shared,
        service: MotionService.shared,
        source: CoreMotionActivitySource(),
        viewerId: { AuthManager.shared.currentUser?.id },
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        becameActive: NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)
            .map { _ in () }
            .eraseToAnyPublisher(),
        ticks: Timer.publish(every: 300, on: .main, in: .common).autoconnect().map { _ in () }.eraseToAnyPublisher(),
        states: CircleStatesCatchUp.shared.source(.motion, from: { $0.motion }, unit: {
            try await MotionService.shared.snapshot()
        })
    )

    private static var accountWatch: AnyCancellable?

    /// Dès l'ouverture de l'app : le Sang écoute, l'émetteur suit la session, et tout s'oublie au changement de compte.
    static func start() {
        guard accountWatch == nil else { return }
        let center = shared
        accountWatch = AuthManager.shared.currentUserPublisher
            .map { $0?.id }
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { userId in center.accountChanged(to: userId) }
    }
}

/// Le compte à qui appartient le cache du mode de déplacement rangé au repos : un autre compte qui ouvre l'app à froid
/// ne lit jamais le mode des Sangs du précédent, ni son relevé des Sangs ouverts.
protocol MotionCacheOwnerStoring: AnyObject {
    var owner: String? { get set }
}

final class UserDefaultsMotionCacheOwner: MotionCacheOwnerStoring {
    private let key = "me.meeshy.motion.cacheOwner"

    nonisolated deinit {}

    var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
