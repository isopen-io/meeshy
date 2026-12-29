import Foundation
import Combine

/// Joue les gestes de rattrapage d'UNE activation du pont, et retient les lectures qui n'ont pas à partir (#26646).
///
/// Un par activation, donc par session ouverte : rien de ce qu'un compte a lu ne dispense le suivant de lire.
final class ConversationCatchUpReads: Sendable {
    /// Rend `true` quand le geste a RÉPONDU ; un échec laisse la lecture due. `since` : une réponse demandée depuis
    /// cet instant, par qui que ce soit, a vu tout ce qui est à rattraper.
    typealias Perform = @Sendable @concurrent (_ gesture: ConversationWindowCatchUp, _ since: Date) async -> Bool

    private struct Deferred: Sendable {
        let gesture: ConversationWindowCatchUp
        let due: Date
    }

    private let coverage = Locked(ConversationCatchUpCoverage())
    private let postponed = Locked<Task<Void, Never>?>(nil)
    private let lane: OrderedEventLane
    private let now: @Sendable () -> Date
    private let sleep: @Sendable @concurrent (Duration) async -> Bool
    private let perform: Perform

    init(
        on lane: OrderedEventLane,
        now: @escaping @Sendable () -> Date,
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool,
        perform: @escaping Perform
    ) {
        self.lane = lane
        self.now = now
        self.sleep = sleep
        self.perform = perform
    }

    deinit { stop() }

    func socketConnected() {
        let instant = now()
        coverage.mutate { $0.listen(from: instant) }
    }

    /// Sans dernier signe connu, la coupure commence quand elle est constatée.
    func socketCut(lastSign: Date?) {
        let instant = lastSign ?? now()
        coverage.mutate { $0.cut(at: instant) }
    }

    /// L'annonce s'applique par sa propre voie ; ici, elle ne fait que presser une lecture qui attendait.
    func announced(_ gesture: ConversationWindowCatchUp) {
        guard coverage.mutate({ $0.announce(gesture) }) else { return }
        lane.submit { [self] in await play([gesture]) }
    }

    /// Dans l'ordre de la liste. Une écriture en file part toujours ; une lecture ne part que si elle est due.
    /// `since` : l'ouverture de la connexion qui le demande ; sinon maintenant.
    func play(_ gestures: [ConversationWindowCatchUp], since opening: Date? = nil) async {
        let since = opening ?? now()
        var waiting: [Deferred] = []
        for gesture in gestures {
            guard gesture.isRead else {
                _ = await perform(gesture, since)
                continue
            }
            let instant = now()
            switch coverage.read({ $0.reading(of: gesture, at: instant) }) {
            case .none:
                continue
            case .later(let due):
                waiting.append(Deferred(gesture: gesture, due: due))
            case .now:
                guard await perform(gesture, since) else { continue }
                coverage.mutate { $0.answered(gesture, askedAt: instant) }
            }
        }
        postpone(waiting)
    }

    func stop() {
        postponed.mutate { $0?.cancel(); $0 = nil }
    }

    func store(in subscriptions: inout Set<AnyCancellable>) {
        AnyCancellable { [self] in stop() }.store(in: &subscriptions)
    }

    /// UNE échéance à la fois : la connexion suivante rejuge toutes les lectures et remplace celle-ci.
    private func postpone(_ waiting: [Deferred]) {
        guard let due = waiting.map(\.due).min() else { return }
        let gestures = waiting.map(\.gesture)
        let delay = Duration.seconds(max(0, due.timeIntervalSince(now())))
        let task = Task { [weak self, sleep] in
            guard await sleep(delay), !Task.isCancelled, let self else { return }
            lane.submit { await self.play(gestures) }
        }
        postponed.mutate { $0?.cancel(); $0 = task }
    }
}
