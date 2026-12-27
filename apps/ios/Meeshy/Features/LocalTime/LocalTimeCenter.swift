import Combine
import Foundation
import MeeshySDK
import UIKit

/// L'HEURE LOCALE D'UN AMI SUR iOS (#18739) — pour toute la durée de l'app, les deux rôles :
///
/// - **l'émetteur** : à l'ouverture d'une session, à chaque socket accrochée, à chaque `NSSystemTimeZoneDidChange` et
///   au retour au premier plan, le fuseau système passe par `LocalTimeReporter`, qui ne rapporte qu'un changement ;
/// - **l'Ami** : `local-time:updated` / `local-time:cleared` tiennent le dictionnaire cache-first
///   (`LocalTimeStateStore`), et l'annonce d'un changement, quand la passerelle en sert une, passe en toast
///   (`CloseOneToast`). Aucun push, jamais un message de conversation.
///
/// Le serveur a déjà jugé (cercle, partage) : ce centre ne rejuge rien. Mon propre fuseau ne m'est jamais montré. Tout
/// passe par UNE file ordonnée : un événement reçu pendant le rattrapage s'applique après lui, et deux rapports ne se
/// croisent pas.
@MainActor
final class LocalTimeCenter {

    let store: LocalTimeStateStore
    let announcer: CloseOneAnnouncing
    let reporter: LocalTimeReporter

    private let states: CircleStateSource<LocalTimeState>
    private let viewerId: () -> String?
    private let displayName: @Sendable @concurrent (String) async -> String?
    private let currentTimeZone: () -> String
    private let lane = OrderedEventLane()
    private var account: String?
    /// Avance à chaque changement de compte : un rattrapage parti sous un compte ne s'applique jamais à un autre.
    private var accountGeneration = 0
    private let cacheOwner: LocalTimeCacheOwnerStoring
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: LocalTimeStateStore,
        announcer: CloseOneAnnouncing,
        service: LocalTimeServiceProviding,
        viewerId: @escaping () -> String?,
        displayName: @escaping @Sendable @concurrent (String) async -> String?,
        currentTimeZone: @escaping () -> String,
        updatedEvents: AnyPublisher<LocalTimeUpdated, Never> = LocalTimeEvents.updated,
        clearedEvents: AnyPublisher<LocalTimeCleared, Never> = LocalTimeEvents.cleared,
        timeZoneChanges: AnyPublisher<Void, Never>,
        foreground: AnyPublisher<Void, Never>,
        connected: AnyPublisher<Bool, Never>,
        cacheOwner: LocalTimeCacheOwnerStoring = UserDefaultsLocalTimeCacheOwner(),
        states: CircleStateSource<LocalTimeState>? = nil
    ) {
        self.cacheOwner = cacheOwner
        self.store = store
        self.announcer = announcer
        self.states = states ?? .unit { try await service.snapshot() }
        self.viewerId = viewerId
        self.displayName = displayName
        self.currentTimeZone = currentTimeZone
        self.reporter = LocalTimeReporter(service: service, isSignedIn: { viewerId() != nil })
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
        timeZoneChanges
            .relay(through: lane) { [weak self] _ in await self?.reportCurrentTimeZone() }
            .store(in: &cancellables)
        foreground
            .relay(through: lane) { [weak self] _ in await self?.reportCurrentTimeZone() }
            .store(in: &cancellables)
        self.states.opened
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    // MARK: - L'Ami

    func receive(_ event: LocalTimeUpdated) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
        guard event.announcement?.kind == .changed else { return }
        let name = await displayName(event.userId)
        announcer.announce(CloseOneToast(userId: event.userId, name: name,
                                         label: LocalTimeWording.pillLabel(name: name, timeZone: event.state.timeZone),
                                         destination: .profile))
    }

    func receive(_ event: LocalTimeCleared) async {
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

    private func reconnected() async {
        await catchUp()
        await reportCurrentTimeZone()
    }

    // MARK: - L'émetteur

    /// Relire le fuseau système maintenant : à l'ouverture d'une session, à la reconnexion, au changement de fuseau et
    /// au retour au premier plan. Le reporter ne laisse partir qu'un changement.
    func reportCurrentTimeZone() async {
        await reporter.observe(timeZone: currentTimeZone())
    }

    // MARK: - Le compte

    /// Le compte change. La déconnexion et le passage à un AUTRE compte oublient les fuseaux des autres et ce qui a été
    /// rapporté ; le premier compte du lancement ne garde le cache (cache d'abord) que s'il en est le PROPRIÉTAIRE. Une
    /// session ouverte rapporte le fuseau de maintenant.
    func accountChanged(to userId: String?) {
        let previous = account
        account = userId
        guard previous != userId else { return }
        accountGeneration += 1
        if userId == nil || previous != nil || cacheOwner.owner != userId {
            store.reset()
        }
        cacheOwner.owner = userId
        reporter.reset()
        guard userId != nil else { return }
        lane.submit { [weak self] in await self?.reportCurrentTimeZone() }
    }

    /// Attend que la file ait tout joué — pour qu'un témoin lise un état arrêté.
    func settle() async {
        await lane.barrier()
    }
}

extension LocalTimeCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = LocalTimeCenter(
        store: .shared,
        announcer: LiveCloseOneAnnouncer.shared,
        service: LocalTimeService.shared,
        viewerId: { AuthManager.shared.currentUser?.id },
        displayName: { userId in await BatteryCenter.cachedDisplayName(of: userId) },
        currentTimeZone: { SystemTimeZone.identifier },
        timeZoneChanges: SystemTimeZone.changes,
        foreground: NotificationCenter.default
            .publisher(for: UIApplication.willEnterForegroundNotification)
            .map { _ in () }
            .eraseToAnyPublisher(),
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        states: CircleStatesCatchUp.shared.source(.localTimes, from: { $0.localTimes }, unit: {
            try await LocalTimeService.shared.snapshot()
        })
    )

    private static var accountWatch: AnyCancellable?

    /// Dès l'ouverture de l'app : l'émetteur suit la session, l'Ami écoute, et tout s'oublie au changement de compte.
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

/// Le compte à qui appartient le cache des fuseaux rangé au repos : un autre compte qui ouvre l'app à froid ne lit
/// jamais les fuseaux des Amis du précédent.
protocol LocalTimeCacheOwnerStoring: AnyObject {
    var owner: String? { get set }
}

final class UserDefaultsLocalTimeCacheOwner: LocalTimeCacheOwnerStoring {
    private let key = "me.meeshy.localTime.cacheOwner"

    nonisolated deinit {}

    var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
