import Combine
import Foundation
import MeeshySDK

/// « JE NE ME SENS PAS BIEN » SUR iOS (#18749, SAN-02) — pour toute la durée de l'app, les deux rôles :
///
/// - **le Sang** : `unwell:declared` / `unwell:cleared` tiennent l'état cache-first (`UnwellStateStore`), rattrapé par
///   l'instantané à chaque socket accrochée ; la levée poussée (`circle_signal_cleared`) le retire aussi, et une
///   déclaration ANNONCÉE passe en toast (`CloseOneToast`) — jamais persistée, jamais un message ;
/// - **la personne qui déclare** : un geste, aucun texte (`POST /me/health/unwell`), posé tout de suite et rendu à
///   l'échec ; « Ça va mieux » (`DELETE`) de même. Sa déclaration est tenue EN MÉMOIRE seulement — un instant de malaise
///   est une donnée de santé, il ne va pas sur le disque. La passerelle ne la relit pas : après une relance, toucher de
///   nouveau le geste la retrouve (`recorded: false`, même `since`).
///
/// Le serveur a déjà jugé (accord, âge, cercles) : ce centre ne rejuge rien. Mon propre état n'est jamais rangé comme
/// celui d'un autre. Tout passe par UNE file ordonnée : un événement reçu pendant le rattrapage s'applique après lui.
@MainActor
final class UnwellCenter: ObservableObject {

    let store: UnwellStateStore
    let announcer: CloseOneAnnouncing

    @Published private(set) var ownDeclaration: UnwellOwnDeclaration?

    private let service: UnwellServiceProviding
    private let states: CircleStateSource<UnwellState>
    private let viewerId: () -> String?
    private let displayName: @Sendable @concurrent (String) async -> String?
    private let now: () -> Date
    private let lane = OrderedEventLane()
    private let cacheOwner: UnwellCacheOwnerStoring
    private var account: String?
    /// Avance à chaque changement de compte : un rattrapage, une annonce ou une réponse partis sous un compte ne
    /// s'appliquent jamais à un autre.
    private var accountGeneration = 0
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: UnwellStateStore,
        announcer: CloseOneAnnouncing,
        service: UnwellServiceProviding,
        viewerId: @escaping () -> String?,
        displayName: @escaping @Sendable @concurrent (String) async -> String?,
        now: @escaping () -> Date = { Date() },
        declaredEvents: AnyPublisher<UnwellDeclared, Never> = UnwellEvents.declared,
        clearedEvents: AnyPublisher<UnwellCleared, Never> = UnwellEvents.cleared,
        connected: AnyPublisher<Bool, Never>,
        cacheOwner: UnwellCacheOwnerStoring = UserDefaultsUnwellCacheOwner(),
        states: CircleStateSource<UnwellState>? = nil
    ) {
        self.store = store
        self.announcer = announcer
        self.service = service
        self.states = states ?? .unit { try await service.snapshot() }
        self.viewerId = viewerId
        self.displayName = displayName
        self.now = now
        self.cacheOwner = cacheOwner
        let lane = self.lane
        declaredEvents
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

    // MARK: - Le Sang

    func receive(_ event: UnwellDeclared) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
        guard event.announcedAt != nil, store.state(for: event.userId) != nil else { return }
        await announce(event.userId)
    }

    func receive(_ event: UnwellCleared) async {
        guard event.userId != viewerId() else { return }
        clear(userId: event.userId)
    }

    /// La levée poussée (`circle_signal_cleared`, même `collapseId` que le signal) : l'état disparaît comme à
    /// `unwell:cleared`.
    func receivePushedClearing(userId: String) {
        guard userId != viewerId() else { return }
        clear(userId: userId)
    }

    /// Le rattrapage à chaque socket accrochée : l'instantané fait foi — pour le compte qui l'a demandé, et lui seul.
    func catchUp() async {
        let generation = accountGeneration
        let viewer = viewerId()
        guard viewer != nil, let items = try? await states.read(), generation == accountGeneration, viewer == viewerId() else { return }
        store.reconcile(with: items.filter { $0.userId != viewer })
    }

    private func clear(userId: String) {
        store.clear(userId: userId)
    }

    /// Le nom se résout HORS du fil principal : une annonce dont le nom revient sous un autre compte ne part pas.
    private func announce(_ userId: String) async {
        let generation = accountGeneration
        let name = await displayName(userId)
        guard generation == accountGeneration, store.state(for: userId) != nil else { return }
        announcer.announce(CloseOneToast(userId: userId, name: name, label: UnwellWording.pillLabel(name: name),
                                         destination: .conversation, isAlert: true))
    }

    // MARK: - La personne qui déclare

    /// Ma déclaration encore ouverte, `nil` sans déclaration ou passé `expiresAt`.
    var openDeclaration: UnwellOwnDeclaration? {
        guard let ownDeclaration, ownDeclaration.isOpen(at: now()) else { return nil }
        return ownDeclaration
    }

    /// « Je ne me sens pas bien » : posé tout de suite, confirmé par l'accusé (son `since` fait foi), rendu à l'échec.
    func declare() async -> UnwellDeclareOutcome {
        let generation = accountGeneration
        let previous = openDeclaration
        let instant = now()
        ownDeclaration = previous ?? UnwellOwnDeclaration(since: instant, expiresAt: instant.addingTimeInterval(UnwellContract.stateTtl))
        let outcome = await service.declare()
        guard generation == accountGeneration else { return outcome }
        guard case .declared(let ack) = outcome else {
            ownDeclaration = previous
            return outcome
        }
        ownDeclaration = UnwellOwnDeclaration(since: ack.since, expiresAt: ack.expiresAt)
        return outcome
    }

    /// « Ça va mieux » : retiré tout de suite, rendu si la levée n'est pas partie.
    func feelBetter() async -> UnwellClearOutcome {
        let generation = accountGeneration
        let previous = openDeclaration
        ownDeclaration = nil
        let outcome = await service.clear()
        guard generation == accountGeneration else { return outcome }
        if case .cleared = outcome { return outcome }
        ownDeclaration = previous
        return outcome
    }

    /// L'accord retiré : la passerelle a déjà effacé l'état chez mes Sangs, il n'y a plus rien à lever.
    func forgetOwnDeclaration() {
        ownDeclaration = nil
    }

    // MARK: - Le compte

    /// Le compte change. La déconnexion et le passage à un AUTRE compte oublient l'état des autres et l'annonce en
    /// cours ; le premier compte du lancement ne garde le cache (cache d'abord) que s'il en est le PROPRIÉTAIRE. Ma
    /// déclaration, tenue en mémoire, ne survit à aucun changement.
    func accountChanged(to userId: String?) {
        let previous = account
        account = userId
        guard previous != userId else { return }
        accountGeneration += 1
        ownDeclaration = nil
        if userId == nil || previous != nil || cacheOwner.owner != userId {
            store.reset()
        }
        cacheOwner.owner = userId
    }

    /// Attend que la file ait tout joué — pour qu'un témoin lise un état arrêté.
    func settle() async {
        await lane.barrier()
    }
}

extension UnwellCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = UnwellCenter(
        store: .shared,
        announcer: LiveCloseOneAnnouncer.shared,
        service: UnwellService.shared,
        viewerId: { AuthManager.shared.currentUser?.id },
        displayName: { userId in await BatteryCenter.cachedDisplayName(of: userId) },
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        states: CircleStatesCatchUp.shared.source(.unwell, from: { $0.unwell }, unit: {
            try await UnwellService.shared.snapshot()
        })
    )

    private static var accountWatch: AnyCancellable?

    /// Dès l'ouverture de l'app (y compris un réveil d'arrière-plan par la levée poussée) : le Sang écoute, et tout
    /// s'oublie au changement de compte.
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

/// Le compte à qui appartient le cache « ne se sent pas bien » rangé au repos : un autre compte qui ouvre l'app à froid
/// ne lit jamais l'état des Sangs du précédent.
protocol UnwellCacheOwnerStoring: AnyObject {
    var owner: String? { get set }
}

final class UserDefaultsUnwellCacheOwner: UnwellCacheOwnerStoring {
    private let key = "me.meeshy.unwell.cacheOwner"

    nonisolated deinit {}

    var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
