import Combine
import Foundation
import MeeshySDK

/// LA DISTANCE D'UN SANG SUR iOS (#18752, PRX-01) — pour toute la durée de l'app, le seul rôle du LECTEUR :
/// `blood-distance:updated` / `blood-distance:cleared` tiennent l'état cache-first (`BloodDistanceStateStore`),
/// rattrapé par l'instantané à chaque socket accrochée. Aucun rapport (le serveur calcule depuis les positions déjà
/// partagées), aucun réglage propre (la distance suit la position du Sang), aucun push, aucune annonce : une distance
/// n'est pas un événement.
///
/// Le serveur a déjà jugé (porte de la carte, les deux positions ouvertes) : ce centre ne rejuge rien. Mon propre état
/// n'est jamais rangé comme celui d'un autre. Tout passe par UNE file ordonnée : un événement reçu pendant le rattrapage
/// s'applique après lui.
@MainActor
final class BloodDistanceCenter {

    let store: BloodDistanceStateStore

    private let states: CircleStateSource<BloodDistanceState>
    private let viewerId: () -> String?
    private let lane = OrderedEventLane()
    private var account: String?
    /// Avance à chaque changement de compte : une lecture partie sous un compte ne s'applique jamais à un autre.
    private var accountGeneration = 0
    private let cacheOwner: BloodDistanceCacheOwnerStoring
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: BloodDistanceStateStore,
        service: BloodDistanceServiceProviding,
        viewerId: @escaping () -> String?,
        updatedEvents: AnyPublisher<BloodDistanceUpdated, Never> = BloodDistanceEvents.updated,
        clearedEvents: AnyPublisher<BloodDistanceCleared, Never> = BloodDistanceEvents.cleared,
        connected: AnyPublisher<Bool, Never>,
        cacheOwner: BloodDistanceCacheOwnerStoring = UserDefaultsBloodDistanceCacheOwner(),
        states: CircleStateSource<BloodDistanceState>? = nil
    ) {
        self.store = store
        self.states = states ?? .unit { try await service.snapshot() }
        self.viewerId = viewerId
        self.cacheOwner = cacheOwner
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
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        self.states.opened
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    func receive(_ event: BloodDistanceUpdated) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
    }

    func receive(_ event: BloodDistanceCleared) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
    }

    /// Le rattrapage à chaque socket accrochée : l'instantané fait foi — pour le compte qui l'a demandé, et lui seul.
    func catchUp() async {
        let generation = accountGeneration
        let viewer = viewerId()
        guard viewer != nil, let items = try? await states.read(),
              generation == accountGeneration, viewer == viewerId() else { return }
        store.reconcile(with: items.filter { $0.userId != viewer })
    }

    /// Le compte change. La déconnexion et le passage à un AUTRE compte oublient les distances tenues ; le premier
    /// compte du lancement ne garde le cache (cache d'abord) que s'il en est le PROPRIÉTAIRE.
    func accountChanged(to userId: String?) {
        let previous = account
        account = userId
        guard previous != userId else { return }
        accountGeneration += 1
        let forgets = userId == nil || previous != nil || cacheOwner.owner != userId
        if forgets { store.reset() }
        cacheOwner.owner = userId
    }

    /// Attend que la file ait tout joué — pour qu'un témoin lise un état arrêté.
    func settle() async {
        await lane.barrier()
    }
}

extension BloodDistanceCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = BloodDistanceCenter(
        store: .shared,
        service: BloodDistanceService.shared,
        viewerId: { AuthManager.shared.currentUser?.id },
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        states: CircleStatesCatchUp.shared.source(.distances, from: { $0.distances }, unit: {
            try await BloodDistanceService.shared.snapshot()
        })
    )

    private static var accountWatch: AnyCancellable?

    /// Dès l'ouverture de l'app : le lecteur écoute, et tout s'oublie au changement de compte.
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

/// Le compte à qui appartient le cache des distances rangé au repos : un autre compte qui ouvre l'app à froid ne lit
/// jamais la distance des Sangs du précédent.
protocol BloodDistanceCacheOwnerStoring: AnyObject {
    var owner: String? { get set }
}

final class UserDefaultsBloodDistanceCacheOwner: BloodDistanceCacheOwnerStoring {
    private let key = "me.meeshy.bloodDistance.cacheOwner"

    nonisolated deinit {}

    var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
