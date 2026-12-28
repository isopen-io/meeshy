import Combine
import Foundation
import MeeshySDK
import UIKit

/// MES PAS DU JOUR SUR iOS (#18750, SAN-04) — pour toute la durée de l'app, les deux rôles :
///
/// - **le Sang** : `activity:updated` / `activity:cleared` tiennent l'état cache-first (`DailyActivityStateStore`),
///   rattrapé par l'instantané à chaque socket accrochée. Aucun push, aucune annonce, aucune notification ;
/// - **l'émetteur** : seulement si l'ACCORD global est valide (version courante) ET que l'autorisation « Mouvements et
///   forme » est accordée, le téléphone lit le podomètre depuis le minuit local, au premier plan (retour, socket
///   accrochée, battement de 5 min), et `DailyActivityReporter` n'envoie que ce qui a changé. Sinon, rien n'est lu ni
///   envoyé. L'autorisation n'est demandée qu'à l'activation de l'accord (`consentChanged`), jamais au démarrage.
///
/// Le serveur a déjà jugé (cercle, accord, âge, jour) : ce centre ne rejuge rien. Mes propres pas ne sont jamais rangés
/// comme ceux d'un autre. Tout passe par UNE file ordonnée : un événement reçu pendant le rattrapage s'applique après lui.
@MainActor
final class DailyActivityCenter {

    let store: DailyActivityStateStore
    let reporter: DailyActivityReporter
    private(set) var consent: DailyActivityConsentSettings?

    private let service: DailyActivityServiceProviding
    private let states: CircleStateSource<DailyActivityState>
    private let pedometer: DailyActivityPedometerSourcing
    private let viewerId: () -> String?
    private let now: () -> Date
    private let timeZone: () -> TimeZone
    private let isForeground: () -> Bool
    private let lane = OrderedEventLane()
    private let cacheOwner: DailyActivityCacheOwnerStoring
    private var account: String?
    /// Avance à chaque changement de compte : une lecture ou une réponse partie sous un compte ne s'applique jamais à un
    /// autre.
    private var accountGeneration = 0
    private var consentFreshness = OwnConsentFreshness()
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: DailyActivityStateStore,
        service: DailyActivityServiceProviding,
        pedometer: DailyActivityPedometerSourcing,
        viewerId: @escaping () -> String?,
        now: @escaping () -> Date = { Date() },
        timeZone: @escaping () -> TimeZone = { .current },
        isForeground: @escaping () -> Bool,
        updatedEvents: AnyPublisher<DailyActivityUpdated, Never> = DailyActivityEvents.updated,
        clearedEvents: AnyPublisher<DailyActivityCleared, Never> = DailyActivityEvents.cleared,
        connected: AnyPublisher<Bool, Never>,
        becameActive: AnyPublisher<Void, Never>,
        ticks: AnyPublisher<Void, Never>,
        cacheOwner: DailyActivityCacheOwnerStoring = UserDefaultsDailyActivityCacheOwner(),
        states: CircleStateSource<DailyActivityState>? = nil
    ) {
        self.store = store
        self.service = service
        self.states = states ?? .unit { try await service.snapshot() }
        self.pedometer = pedometer
        self.viewerId = viewerId
        self.now = now
        self.timeZone = timeZone
        self.isForeground = isForeground
        self.cacheOwner = cacheOwner
        self.reporter = DailyActivityReporter(service: service)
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
        becameActive.merge(with: ticks)
            .relay(through: lane) { [weak self] _ in await self?.remind() }
            .store(in: &cancellables)
        self.states.opened
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    // MARK: - Le Sang

    func receive(_ event: DailyActivityUpdated) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
    }

    func receive(_ event: DailyActivityCleared) async {
        guard event.userId != viewerId() else { return }
        store.clear(userId: event.userId)
    }

    /// Le rattrapage à chaque socket accrochée : l'instantané fait foi — pour le compte qui l'a demandé, et lui seul.
    func catchUp() async {
        let generation = accountGeneration
        let viewer = viewerId()
        guard viewer != nil, let items = try? await states.read(), generation == accountGeneration, viewer == viewerId() else { return }
        store.reconcile(with: items.filter { $0.userId != viewer })
    }

    // MARK: - L'émetteur

    /// L'accord relu : à l'ouverture d'une session et à chaque socket accrochée.
    func refreshConsent() async {
        let generation = accountGeneration
        guard viewerId() != nil, let served = try? await service.consentSettings(), generation == accountGeneration else { return }
        consentFreshness.noteRead(at: now())
        apply(consent: served)
    }

    /// L'accord vient de changer dans Moi. Donné : l'autorisation « Mouvements et forme » se demande MAINTENANT (et
    /// seulement maintenant), puis les pas du jour partent. Retiré : plus rien ne se lit ni ne part.
    func consentChanged(_ settings: DailyActivityConsentSettings) {
        let generation = accountGeneration
        lane.submit { [weak self] in
            await self?.applyConsentChange(settings, generation: generation)
        }
    }

    private func applyConsentChange(_ settings: DailyActivityConsentSettings, generation: Int) async {
        guard generation == accountGeneration else { return }
        let granted = settings.isConsented && consent?.isConsented != true
        apply(consent: settings)
        guard granted else { return }
        await pedometer.requestAuthorization()
        await remind()
    }

    /// Le retour au premier plan, la socket accrochée et le battement : lire les pas du jour et envoyer ce qui a changé.
    func remind() async {
        guard collects, isForeground() else { return }
        let generation = accountGeneration
        let instant = now()
        let zone = timeZone()
        let start = DailyActivityDay.startOfDay(of: instant, in: zone)
        guard let reading = await pedometer.reading(from: start, to: instant), generation == accountGeneration, collects else { return }
        let report = DailyActivityReportPolicy.report(of: reading, at: instant, in: zone)
        guard await reporter.submit(report, now: instant) == .consentRequired, generation == accountGeneration else { return }
        await refreshConsent()
    }

    private var collects: Bool {
        viewerId() != nil && consent?.isConsented == true && pedometer.isAuthorized
    }

    private func apply(consent next: DailyActivityConsentSettings) {
        consent = next
        if !next.isConsented { reporter.reset() }
    }

    private func reconnected() async {
        await catchUp()
        if consentFreshness.isStale(at: now()) { await refreshConsent() }
        await remind()
    }

    // MARK: - Le compte

    /// Le compte change. La déconnexion et le passage à un AUTRE compte oublient l'état des autres ; le premier compte du
    /// lancement ne garde le cache (cache d'abord) que s'il en est le PROPRIÉTAIRE. L'accord lu et le dernier rapport ne
    /// survivent à aucun changement ; une session ouverte relit l'accord.
    func accountChanged(to userId: String?) {
        let previous = account
        account = userId
        guard previous != userId else { return }
        accountGeneration += 1
        consentFreshness.forget()
        consent = nil
        reporter.reset()
        if userId == nil || previous != nil || cacheOwner.owner != userId {
            store.reset()
        }
        cacheOwner.owner = userId
        guard userId != nil else { return }
        lane.submit { [weak self] in
            await self?.refreshConsent()
        }
    }

    /// Attend que la file ait tout joué — pour qu'un témoin lise un état arrêté.
    func settle() async {
        await lane.barrier()
    }
}

extension DailyActivityCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = DailyActivityCenter(
        store: .shared,
        service: DailyActivityService.shared,
        pedometer: CoreMotionPedometerSource(),
        viewerId: { AuthManager.shared.currentUser?.id },
        isForeground: { UIApplication.shared.applicationState == .active },
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        becameActive: NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)
            .map { _ in () }
            .eraseToAnyPublisher(),
        ticks: Timer.publish(every: 300, on: .main, in: .common).autoconnect().map { _ in () }.eraseToAnyPublisher(),
        states: CircleStatesCatchUp.shared.source(.activity, from: { $0.activity }, unit: {
            try await DailyActivityService.shared.snapshot()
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

/// Le compte à qui appartient le cache des pas rangé au repos : un autre compte qui ouvre l'app à froid ne lit jamais
/// les pas des Sangs du précédent.
protocol DailyActivityCacheOwnerStoring: AnyObject {
    var owner: String? { get set }
}

final class UserDefaultsDailyActivityCacheOwner: DailyActivityCacheOwnerStoring {
    private let key = "me.meeshy.dailyActivity.cacheOwner"

    nonisolated deinit {}

    var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
