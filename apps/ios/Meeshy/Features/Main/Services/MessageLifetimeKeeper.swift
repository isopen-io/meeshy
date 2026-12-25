import Combine
import Foundation
import MeeshySDK
import os

/// Couture de test du lancement : ce que l'application demande au gardien.
@MainActor
protocol MessageLifetimeKeeperProviding: AnyObject {
    func start()
}

/// **À l'échéance, l'appareil retire lui-même le message** (#26334), réseau ou
/// pas. Un seul réveil pour toute la base, sur la plus proche des échéances
/// qu'elle connaît ; il se recale à chaque écriture, à chaque reprise de la base
/// et à chaque changement de compte. Ce que la base annonce parti, à l'échéance
/// ou parce que le serveur l'a dit, quitte aussi le reste de l'appareil.
@MainActor
final class MessageLifetimeKeeper: MessageLifetimeKeeperProviding {
    nonisolated deinit {}

    static let shared = MessageLifetimeKeeper()

    /// Une base qui refuse l'écriture se redemande après ce délai.
    static let retryDelay: TimeInterval = 60
    /// Une rafale d'écritures ne recale le réveil qu'une fois par seconde.
    private static let quietDelay: DispatchQueue.SchedulerTimeType.Stride = .seconds(1)

    struct Steps {
        var nextDeadline: @MainActor () async throws -> Date?
        var sweep: @MainActor (Date) async throws -> [DepartedMessage]
        /// N'attend pas : le retrait relit parfois le serveur, une passe jamais.
        var withdraw: @MainActor ([DepartedMessage]) -> Void
        var sleep: @MainActor (TimeInterval) async -> Bool = { await cancellableSleep(for: .seconds($0)) }
        var now: @MainActor () -> Date = { Date() }
    }

    private let steps: Steps
    private var loop: Task<Void, Never>?
    private var observation: AnyCancellable?
    private var departures: AnyCancellable?

    init(steps: Steps? = nil) {
        self.steps = steps ?? .live
    }

    func start() {
        follow()
    }

    func follow(
        _ center: NotificationCenter = .default,
        accounts: AnyPublisher<Bool, Never> = AuthManager.shared.$isAuthenticated.eraseToAnyPublisher()
    ) {
        let wakes = center.publisher(for: .messageStoreShouldRefresh)
            .merge(with: center.publisher(for: DatabaseSuspension.didResume))
            .receive(on: DispatchQueue.main)
            .map { _ in () }
        observation = accounts
            .receive(on: DispatchQueue.main)
            .map { _ in () }
            .merge(with: wakes)
            .throttle(for: Self.quietDelay, scheduler: DispatchQueue.main, latest: true)
            .sink { [weak self] _ in self?.refresh() }
        departures = center.publisher(for: .messageStoreShouldRefresh)
            .receive(on: DispatchQueue.main)
            .map { $0.departedMessages }
            .filter { !$0.isEmpty }
            .sink { [weak self] departed in self?.steps.withdraw(departed) }
    }

    func refresh() {
        loop?.cancel()
        let sleep = steps.sleep
        loop = Task { [weak self] in
            while !Task.isCancelled, let wait = await self?.pass() {
                guard await sleep(wait) else { return }
            }
        }
    }

    /// Retire ce qui est échu, puis dit combien attendre. `nil` : aucune
    /// échéance n'approche, aucun réveil.
    func pass() async -> TimeInterval? {
        do {
            while let wait = MessageLifetimeDeparture.wait(until: try await steps.nextDeadline(), from: steps.now()) {
                guard wait <= 0 else { return wait }
                let departed = try await steps.sweep(steps.now())
                guard !departed.isEmpty else { return Self.retryDelay }
            }
            return nil
        } catch {
            Logger.messages.warning("[MessageLifetimeKeeper] pass failed: \(error.localizedDescription, privacy: .public)")
            return Self.retryDelay
        }
    }
}

extension MessageLifetimeKeeper.Steps {
    static var live: Self {
        Self(
            nextDeadline: { try await store.nextDeadline() },
            sweep: { try await store.sweep(now: $0) },
            withdraw: { departed in Task { await MessageLifetimeWithdrawal().withdraw(departed) } }
        )
    }

    /// La base du compte ACTIF, relue à chaque pas.
    private static var store: MessageLifetimeStore {
        MessageLifetimeStore(persistence: DependencyContainer.shared.messagePersistence)
    }
}
