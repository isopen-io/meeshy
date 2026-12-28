import Combine
import Foundation
import MeeshySDK

/// Le rattrapage d'un fil OUVERT après un retour dans l'app (#26647) : une passe, jamais deux.
///
/// Le retour et la reconnexion le lançaient chacun, fondus seulement dans une fenêtre de deux secondes : sur un réseau
/// lent, la même fenêtre se relisait deux fois. Il attend désormais ce que sont devenus les sockets. Gardés vivants, ils
/// n'annonceront aucune reconnexion : il part tout de suite. En train de se rebâtir, leur reconnexion le joue, et un
/// filet le joue sans elle quand elle ne vient pas.
@MainActor
final class ResumeThreadCatchUp {
    nonisolated deinit {}

    static let patience: Duration = .seconds(10)

    private let sleep: @Sendable @concurrent (Duration) async -> Bool
    private let catchUp: @MainActor () -> Void
    private var subscriptions = Set<AnyCancellable>()
    /// Ne retient pas ce rattrapage : un fil fermé pendant l'attente ne rejoue rien.
    private var fallback: Task<Void, Never>?

    init(
        resumes: AnyPublisher<SocketResumeOutcome, Never>,
        reconnections: AnyPublisher<Void, Never>,
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool = { await cancellableSleep(for: $0) },
        catchUp: @escaping @MainActor () -> Void
    ) {
        self.sleep = sleep
        self.catchUp = catchUp
        resumes
            .receive(on: DispatchQueue.main)
            .sink { [weak self] outcome in self?.resumed(outcome) }
            .store(in: &subscriptions)
        reconnections
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.play() }
            .store(in: &subscriptions)
    }

    private func resumed(_ outcome: SocketResumeOutcome) {
        guard outcome == .rebuilding else { return play() }
        fallback?.cancel()
        fallback = Task { [weak self, sleep] in
            guard await sleep(ResumeThreadCatchUp.patience), !Task.isCancelled else { return }
            self?.play()
        }
    }

    private func play() {
        fallback?.cancel()
        fallback = nil
        catchUp()
    }
}
