import Combine
import Foundation
import MeeshySDK

/// « DISPO POUR UN APPEL » SUR iOS (#18743, TEL-07) — pour toute la durée de l'app, les deux rôles :
///
/// - **le lecteur** : `call-availability:updated` / `call-availability:cleared` tiennent le statut cache-first
///   (`CallAvailabilityStateStore`), rattrapé par l'instantané à chaque socket accrochée ; la fin poussée
///   (`call_availability_ended`) le retire aussi, et une pose ANNONCÉE passe en toast
///   (`CloseOneToast`) — jamais persistée, jamais un message. L'expiration n'émet rien : la vue masque
///   à `until` ;
/// - **la personne qui se pose** : un toucher, une durée fermée (`PUT /me/call-availability`), posé tout de suite et
///   rendu à l'échec ; « Plus dispo » (`DELETE`) de même. Son statut se RELIT sur chacun de ses appareils
///   (`GET /me/call-availability`) au chargement de Moi et à chaque socket accrochée. Un 503 se rejoue une fois.
///
/// Le serveur a déjà jugé (cercles, exclusion, mode fantôme) : ce centre ne rejuge rien. Mon propre statut n'est jamais
/// rangé comme celui d'un autre. Tout passe par UNE file ordonnée : un événement reçu pendant le rattrapage s'applique
/// après lui.
@MainActor
final class CallAvailabilityCenter: ObservableObject {

    let store: CallAvailabilityStateStore
    let announcer: CloseOneAnnouncing

    @Published private(set) var own: CallAvailabilityWindow?

    private let service: CallAvailabilityServiceProviding
    private let states: CircleStateSource<CallAvailabilityState>
    private let viewerId: () -> String?
    private let displayName: @Sendable @concurrent (String) async -> String?
    private let now: () -> Date
    private let timeZone: () -> TimeZone
    private let lane = OrderedEventLane()
    private let cacheOwner: CallAvailabilityCacheOwnerStoring
    private var account: String?
    /// Avance à chaque changement de compte : un rattrapage, une annonce ou une réponse partis sous un compte ne
    /// s'appliquent jamais à un autre.
    private var accountGeneration = 0
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: CallAvailabilityStateStore,
        announcer: CloseOneAnnouncing,
        service: CallAvailabilityServiceProviding,
        viewerId: @escaping () -> String?,
        displayName: @escaping @Sendable @concurrent (String) async -> String?,
        now: @escaping () -> Date = { Date() },
        timeZone: @escaping () -> TimeZone = { TimeZone.current },
        updatedEvents: AnyPublisher<CallAvailabilityUpdated, Never> = CallAvailabilityEvents.updated,
        clearedEvents: AnyPublisher<CallAvailabilityCleared, Never> = CallAvailabilityEvents.cleared,
        connected: AnyPublisher<Bool, Never>,
        cacheOwner: CallAvailabilityCacheOwnerStoring = UserDefaultsCallAvailabilityCacheOwner(),
        states: CircleStateSource<CallAvailabilityState>? = nil
    ) {
        self.store = store
        self.announcer = announcer
        self.service = service
        self.states = states ?? .unit { try await service.snapshot() }
        self.viewerId = viewerId
        self.displayName = displayName
        self.now = now
        self.timeZone = timeZone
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

    // MARK: - Le lecteur

    func receive(_ event: CallAvailabilityUpdated) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
        guard event.announcedAt != nil, store.state(for: event.userId) != nil else { return }
        await announce(event.userId)
    }

    func receive(_ event: CallAvailabilityCleared) async {
        guard event.userId != viewerId() else { return }
        clear(userId: event.userId)
    }

    /// La fin poussée (`call_availability_ended`, même fil que la pose) : le statut disparaît comme à
    /// `call-availability:cleared`.
    func receivePushedEnd(userId: String) {
        guard userId != viewerId() else { return }
        clear(userId: userId)
    }

    /// Le rattrapage à chaque socket accrochée : l'instantané fait foi pour les autres, `GET /me` pour moi — pour le
    /// compte qui l'a demandé, et lui seul.
    func catchUp() async {
        let generation = accountGeneration
        let viewer = viewerId()
        guard viewer != nil else { return }
        async let ownRead: Void = refreshOwn()
        let served = try? await states.read()
        await ownRead
        guard let items = served, generation == accountGeneration, viewer == viewerId() else { return }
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
        announcer.announce(CloseOneToast(userId: userId, name: name, label: CallAvailabilityWording.pillLabel(name: name),
                                         destination: .conversation))
    }

    // MARK: - La personne qui se pose

    /// Mon statut encore ouvert, `nil` sans statut ou passé `until`.
    var openOwn: CallAvailabilityWindow? {
        guard let own, own.isOpen(at: now()) else { return nil }
        return own
    }

    /// Mon statut relu sur le serveur, tel que mes autres appareils l'ont posé. Hors ligne, ce qu'on tient reste.
    func refreshOwn() async {
        let generation = accountGeneration
        guard let served = try? await service.mine(), generation == accountGeneration else { return }
        own = served
    }

    /// « 1 heure » ou « Ce soir » : posé tout de suite, confirmé par l'accusé (sa fenêtre fait foi), rendu à l'échec.
    func set(_ duration: CallAvailabilityDuration) async -> CallAvailabilitySetOutcome {
        let generation = accountGeneration
        let previous = openOwn
        let zone = timeZone()
        own = CallAvailabilityDisplay.provisionalWindow(duration, now: now(), timeZone: zone)
        var outcome = await service.set(duration, timezone: zone.identifier)
        if outcome == .busy, generation == accountGeneration { outcome = await service.set(duration, timezone: zone.identifier) }
        guard generation == accountGeneration else { return outcome }
        guard case .set(let ack) = outcome else {
            own = previous
            return outcome
        }
        own = ack.window
        return outcome
    }

    /// « Plus dispo » : retiré tout de suite, rendu si l'extinction n'est pas partie.
    func end() async -> CallAvailabilityClearOutcome {
        let generation = accountGeneration
        let previous = openOwn
        own = nil
        var outcome = await service.clear()
        if outcome == .busy, generation == accountGeneration { outcome = await service.clear() }
        guard generation == accountGeneration else { return outcome }
        if case .cleared = outcome { return outcome }
        own = previous
        return outcome
    }

    // MARK: - Le compte

    /// Le compte change. La déconnexion et le passage à un AUTRE compte oublient le statut des autres, l'annonce en cours
    /// et le mien ; le premier compte du lancement ne garde le cache (cache d'abord) que s'il en est le PROPRIÉTAIRE.
    func accountChanged(to userId: String?) {
        let previous = account
        account = userId
        guard previous != userId else { return }
        accountGeneration += 1
        own = nil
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

extension CallAvailabilityCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = CallAvailabilityCenter(
        store: .shared,
        announcer: LiveCloseOneAnnouncer.shared,
        service: CallAvailabilityService.shared,
        viewerId: { AuthManager.shared.currentUser?.id },
        displayName: { userId in await BatteryCenter.cachedDisplayName(of: userId) },
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        states: CircleStatesCatchUp.shared.source(.callAvailability, from: { $0.callAvailability }, unit: {
            try await CallAvailabilityService.shared.snapshot()
        })
    )

    private static var accountWatch: AnyCancellable?

    /// Dès l'ouverture de l'app (y compris un réveil d'arrière-plan par la fin poussée) : le lecteur écoute, et tout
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

/// Le compte à qui appartient le cache « dispo pour un appel » rangé au repos : un autre compte qui ouvre l'app à froid
/// ne lit jamais le statut des Amis du précédent.
protocol CallAvailabilityCacheOwnerStoring: AnyObject {
    var owner: String? { get set }
}

final class UserDefaultsCallAvailabilityCacheOwner: CallAvailabilityCacheOwnerStoring {
    private let key = "me.meeshy.callAvailability.cacheOwner"

    nonisolated deinit {}

    var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
