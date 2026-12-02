import Combine
import Foundation
import MeeshySDK

/// L'AVIS « HORS PLAGE » DE « POUR TOI » (#21268) — l'instant du dernier geste qui aurait fait avancer la mission
/// personnelle mais est arrivé hors de sa plage (`game:missions-updated` `personalOutsideWindow`). La carte le dit une
/// minute ; l'avis s'oublie de lui-même passé ce délai. L'écoute commence au premier lecteur (`shared`) et reste pour la
/// session : un geste fait ensuite dans une conversation est retenu, et la carte le dit quand on y revient dans la
/// minute. Miroir de `apps/web/src/lib/game/personal-outside-window-store.ts`.
@MainActor
final class GamePersonalOutsideWindow: ObservableObject {
    static let noticeDuration: TimeInterval = 60
    static let shared = GamePersonalOutsideWindow()

    @Published private(set) var lastAt: Date?

    nonisolated deinit {}

    private let keep: TimeInterval
    private let now: () -> Date
    private var forget: Task<Void, Never>?
    private var subscription: AnyCancellable?

    init(center: NotificationCenter = .default, keep: TimeInterval = noticeDuration, now: @escaping () -> Date = Date.init) {
        self.keep = keep
        self.now = now
        subscription = center.publisher(for: .gameMissionsUpdated)
            .compactMap { ($0.object as? GameMissionsUpdatedEvent)?.personalOutsideWindow == true ? () : nil }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.note() }
    }

    /// Ce que le magasin de la session retient, pour un lecteur qui le reçoit par injection.
    static func live() -> AnyPublisher<Date?, Never> {
        shared.$lastAt.eraseToAnyPublisher()
    }

    /// Un geste est arrivé hors de la plage : retenu, puis oublié passé le délai — un nouveau geste repousse l'oubli.
    func note() {
        forget?.cancel()
        lastAt = now()
        let keep = self.keep
        forget = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(keep))
            } catch {
                return
            }
            self?.lastAt = nil
        }
    }

    /// L'avis se montre une minute après le geste, avant comme après la plage — jamais pendant, jamais une fois la mission
    /// faite. Un avis plus récent que l'horloge de la carte (qui ne bat qu'à la minute) se montre aussitôt.
    static func noticeShown(at: Date?, phase: GameMissionClock.Phase?, now: Date) -> Bool {
        guard let at else { return false }
        switch phase {
        case .upcoming, .missed: return now.timeIntervalSince(at) < noticeDuration
        case .running, .done, .finished, nil: return false
        }
    }
}
