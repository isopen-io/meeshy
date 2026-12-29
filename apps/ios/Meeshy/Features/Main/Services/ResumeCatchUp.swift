import Combine
import Foundation
import MeeshySDK

/// Le rattrapage d'UN retour dans l'app (#26647) : celui qui suit la reconnexion du socket, et lui seul.
///
/// À chaque `didReconnect`, `ConversationSyncEngine` rejoue le delta de la liste et `ConversationSocketHandler` relit le
/// fil ouvert, sans anti-rafale : ce sont les seules passes qui ferment la fenêtre entre une lecture et le retour des
/// salles. Celles que la reprise jouait avant elles relisaient la même fenêtre pour rien. Il n'en reste que le FILET,
/// quand la reconnexion tarde (réseau lent, WebSocket bloqué) ou n'en est pas une (première connexion du processus).
/// Même règle que `ForegroundCatchUps.kt` (Android) et `live-coverage.ts` (web).
@MainActor
final class ResumeCatchUp {
    nonisolated deinit {}

    static let shared = ResumeCatchUp()

    static let reconnectionGrace: Duration = .seconds(2)

    /// Un retour que la reconnexion ne rattrape pas : elle ne viendra pas, ou n'est pas venue à temps. Le fil ouvert s'y
    /// relit en même temps que la liste, sur une base déjà rouverte (`willEnterForeground` la trouvait suspendue).
    let uncovered = PassthroughSubject<Void, Never>()

    private let reconnections: AnyPublisher<Void, Never>
    private let sleep: @Sendable @concurrent (Duration) async -> Bool
    private let catchUp: @MainActor () async -> Void
    private var reconnection: AnyCancellable?
    private var fallback: Task<Void, Never>?

    /// `catchUp` : la liste des conversations. Un invité n'en a pas, il n'a que son fil ouvert.
    init(
        reconnections: AnyPublisher<Void, Never> = MessageSocketManager.shared.didReconnect.eraseToAnyPublisher(),
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool = { await cancellableSleep(for: $0) },
        catchUp: @escaping @MainActor () async -> Void = {
            guard AuthManager.shared.isAuthenticated else { return }
            _ = await ConversationSyncEngine.shared.syncSinceLastCheckpoint()
        }
    ) {
        self.reconnections = reconnections
        self.sleep = sleep
        self.catchUp = catchUp
    }

    /// À appeler AVANT de rebâtir les sockets : leur reconnexion rattrape, et le filet se retire devant elle.
    func followReconnection() {
        cancel()
        reconnection = reconnections
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.cancel() }
        fallback = Task { [weak self, sleep] in
            guard await sleep(ResumeCatchUp.reconnectionGrace), !Task.isCancelled else { return }
            await self?.playFallback()
        }
    }

    /// Les sockets sont restés ouverts (appel en cours, ou court passage en arrière-plan) : aucune reconnexion ne viendra, le rattrapage part sans attendre
    /// et sans retenir la suite de la reprise.
    func playNow() {
        cancel()
        uncovered.send(())
        Task { [catchUp] in await catchUp() }
    }

    /// Repartie en arrière-plan : le filet ne relit rien sur une base qui va se suspendre.
    func cancel() {
        reconnection = nil
        fallback?.cancel()
        fallback = nil
    }

    /// Le filet se détache AVANT de lire : une reconnexion survenue pendant sa lecture annulerait la tâche, et le moteur
    /// y rejoue justement le rattrapage que cette reconnexion demande.
    private func playFallback() async {
        reconnection = nil
        fallback = nil
        uncovered.send(())
        await catchUp()
    }
}
