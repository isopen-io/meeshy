import Combine
import Foundation
import MeeshySDK
import UIKit

/// LE SOMMEIL DÉDUIT SUR iOS (#18740) — pour toute la durée de l'app, les deux rôles :
///
/// - **l'émetteur** : derrière son accord global SEULEMENT, chaque passage au premier plan, en arrière-plan et chaque
///   changement de charge entre au journal de l'appareil ; `SleepReporter` en déduit les passages (fonction pure) et
///   les rapporte un par un. Sans accord, rien n'est collecté ni envoyé, et le retrait efface le journal ;
/// - **le Proche** : `sleep:updated` / `sleep:cleared` tiennent l'état cache-first (`SleepStateStore`), et l'annonce
///   d'un réveil passe en toast (`CloseOneToast`). Aucun push, jamais un message de conversation.
///
/// Le serveur a déjà jugé (cercle, accords) : ce centre ne rejuge rien. Mon propre état n'est jamais rangé comme celui
/// d'un autre. Tout passe par UNE file ordonnée : un événement reçu pendant le rattrapage s'applique après lui.
@MainActor
final class SleepCenter {

    let store: SleepStateStore
    let announcer: CloseOneAnnouncing
    let consent: SleepConsentStore
    let reporter: SleepReporter

    private let service: SleepServiceProviding
    private let states: CircleStateSource<SleepState>
    private let viewerId: () -> String?
    private let displayName: @Sendable @concurrent (String) async -> String?
    private let isCharging: () -> Bool?
    private let now: () -> Date
    private let lane = OrderedEventLane()
    private var account: String?
    /// Avance à chaque changement de compte : une lecture partie sous un compte ne s'applique jamais à un autre.
    private var accountGeneration = 0
    private var consentFreshness = OwnConsentFreshness()
    private let cacheOwner: SleepCacheOwnerStoring
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: SleepStateStore,
        announcer: CloseOneAnnouncing,
        consent: SleepConsentStore,
        service: SleepServiceProviding,
        journal: SleepJournalStoring,
        viewerId: @escaping () -> String?,
        displayName: @escaping @Sendable @concurrent (String) async -> String?,
        isCharging: @escaping () -> Bool?,
        now: @escaping () -> Date = { Date() },
        calendar: @escaping () -> Calendar = { Calendar.current },
        updatedEvents: AnyPublisher<SleepUpdated, Never> = SleepEvents.updated,
        clearedEvents: AnyPublisher<SleepCleared, Never> = SleepEvents.cleared,
        becameActive: AnyPublisher<Void, Never>,
        wentInactive: AnyPublisher<Void, Never>,
        chargeChanges: AnyPublisher<Void, Never>,
        connected: AnyPublisher<Bool, Never>,
        cacheOwner: SleepCacheOwnerStoring = UserDefaultsSleepCacheOwner(),
        states: CircleStateSource<SleepState>? = nil
    ) {
        self.store = store
        self.announcer = announcer
        self.consent = consent
        self.service = service
        self.states = states ?? .unit { try await service.snapshot() }
        self.viewerId = viewerId
        self.displayName = displayName
        self.isCharging = isCharging
        self.now = now
        self.cacheOwner = cacheOwner
        self.reporter = SleepReporter(service: service, storage: journal, calendar: calendar)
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
        becameActive
            .relay(through: lane) { [weak self] _ in await self?.deviceBecameActive() }
            .store(in: &cancellables)
        wentInactive
            .relay(through: lane) { [weak self] _ in await self?.deviceWentInactive() }
            .store(in: &cancellables)
        chargeChanges
            .relay(through: lane) { [weak self] _ in await self?.chargeChanged() }
            .store(in: &cancellables)
        consent.$settings
            .removeDuplicates()
            .sink { [weak self] settings in self?.consentChanged(settings) }
            .store(in: &cancellables)
        self.states.opened
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    // MARK: - Le Proche

    func receive(_ event: SleepUpdated) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
        guard event.announcement?.kind == .woke, event.state.state == .awake else { return }
        let name = await displayName(event.userId)
        announcer.announce(CloseOneToast(userId: event.userId, name: name,
                                         label: SleepWording.pillLabel(name: name, wokeAt: event.state.since),
                                         destination: .profile))
    }

    func receive(_ event: SleepCleared) async {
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

    /// L'accord global relu : à l'ouverture d'une session, et à une socket accrochée quand la dernière lecture a vieilli.
    func refreshConsent() async {
        let generation = accountGeneration
        guard viewerId() != nil, let served = try? await service.consentSettings(), generation == accountGeneration else { return }
        consentFreshness.noteRead(at: now())
        consent.set(served)
    }

    /// Le retour au premier plan : la charge lue maintenant, l'activité, puis ce que la nuit a laissé à rapporter.
    func deviceBecameActive() async {
        guard collects else { return }
        let instant = now()
        reporter.observeCharging(isCharging(), at: instant)
        reporter.record(.active, at: instant)
        await flush()
    }

    /// L'entrée en arrière-plan (écran éteint, autre app) : le début d'une inactivité, avec la charge du moment.
    func deviceWentInactive() async {
        guard collects else { return }
        let instant = now()
        reporter.observeCharging(isCharging(), at: instant)
        reporter.record(.inactive, at: instant)
        await flush()
    }

    func chargeChanged() async {
        guard collects else { return }
        reporter.observeCharging(isCharging(), at: now())
        await flush()
    }

    /// « Je dors » / « Je suis réveillé·e » — jamais sans accord.
    func reportManual(_ state: SleepStateValue) async -> SleepReportOutcome {
        guard collects else { return .consentRequired }
        let outcome = await reporter.reportManual(state, at: now())
        if outcome == .consentRequired { consentRefusedByServer() }
        return outcome
    }

    private var collects: Bool { viewerId() != nil && consent.isConsented }

    private func reconnected() async {
        await catchUp()
        if consentFreshness.isStale(at: now()) { await refreshConsent() }
        await flushIfCollecting()
    }

    private func flushIfCollecting() async {
        guard collects else { return }
        await flush()
    }

    private func flush() async {
        guard await reporter.flush(now: now()) == .consentRequired else { return }
        consentRefusedByServer()
    }

    /// 403 `SLEEP_CONSENT_REQUIRED` : l'accord n'est plus là ; on le relira, rien ne part d'ici là.
    private func consentRefusedByServer() {
        consentFreshness.forget()
        consent.set(consent.settings?.withdrawn)
    }

    /// Un accord retiré efface le journal de l'appareil : la collecte s'arrête et rien de ce qu'elle a vu ne reste.
    private func consentChanged(_ settings: SleepConsentSettings?) {
        guard let settings, !settings.isConsented else { return }
        reporter.reset()
    }

    // MARK: - Le compte

    /// Le compte change. La déconnexion et le passage à un AUTRE compte oublient l'état des autres, l'accord et le
    /// journal ; le premier compte du lancement ne garde le cache (cache d'abord) que s'il en est le PROPRIÉTAIRE. Une
    /// session ouverte relit l'accord, puis l'instant présent.
    func accountChanged(to userId: String?) {
        let previous = account
        account = userId
        guard previous != userId else { return }
        accountGeneration += 1
        consentFreshness.forget()
        consent.set(nil)
        if userId == nil || previous != nil || cacheOwner.owner != userId {
            store.reset()
            reporter.reset()
        }
        cacheOwner.owner = userId
        guard userId != nil else { return }
        lane.submit { [weak self] in
            await self?.refreshConsent()
            await self?.deviceBecameActive()
        }
    }

    /// Attend que la file ait tout joué — pour qu'un témoin lise un état arrêté.
    func settle() async {
        await lane.barrier()
    }
}

extension SleepCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = SleepCenter(
        store: .shared,
        announcer: LiveCloseOneAnnouncer.shared,
        consent: .shared,
        service: SleepService.shared,
        journal: UserDefaultsSleepJournal(),
        viewerId: { AuthManager.shared.currentUser?.id },
        displayName: { userId in await BatteryCenter.cachedDisplayName(of: userId) },
        isCharging: { DeviceSleepSignals.isCharging() },
        becameActive: DeviceSleepSignals.becameActive,
        wentInactive: DeviceSleepSignals.wentInactive,
        chargeChanges: DeviceSleepSignals.chargeChanges,
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        states: CircleStatesCatchUp.shared.source(.sleep, from: { $0.sleep }, unit: {
            try await SleepService.shared.snapshot()
        })
    )

    private static var accountWatch: AnyCancellable?

    /// Dès l'ouverture de l'app : l'émetteur suit la session, le Proche écoute, et tout s'oublie au changement de compte.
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

/// Le compte à qui appartient le cache du sommeil rangé au repos : un autre compte qui ouvre l'app à froid ne lit
/// jamais le sommeil des proches du précédent, ni le journal de l'appareil du précédent.
protocol SleepCacheOwnerStoring: AnyObject {
    var owner: String? { get set }
}

final class UserDefaultsSleepCacheOwner: SleepCacheOwnerStoring {
    private let key = "me.meeshy.sleep.cacheOwner"

    nonisolated deinit {}

    var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
}
