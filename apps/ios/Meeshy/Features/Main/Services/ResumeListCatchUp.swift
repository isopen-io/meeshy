import Combine
import Foundation
import MeeshySDK

/// Le rattrapage de la liste après UN retour dans l'app (#26647) : celui qui suit la reconnexion du socket, et lui seul.
///
/// `ConversationSyncEngine` rejoue son delta à chaque `didReconnect`, sans anti-rafale : c'est la seule passe qui
/// ferme la fenêtre entre une lecture et le retour des salles. Celle que la reprise jouait avant elle relisait la même
/// fenêtre pour rien. Elle ne sert plus que de FILET, quand la reconnexion tarde (réseau lent, WebSocket bloqué) ou
/// n'en est pas une (première connexion du processus).
@MainActor
final class ResumeListCatchUp {
    nonisolated deinit {}

    static let reconnectionGrace: Duration = .seconds(2)

    private let reconnections: AnyPublisher<Void, Never>
    private let sleep: @Sendable @concurrent (Duration) async -> Bool
    private let catchUp: @MainActor () async -> Void
    private var reconnection: AnyCancellable?
    private var fallback: Task<Void, Never>?

    init(
        reconnections: AnyPublisher<Void, Never> = MessageSocketManager.shared.didReconnect.eraseToAnyPublisher(),
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool = { await cancellableSleep(for: $0) },
        catchUp: @escaping @MainActor () async -> Void = { _ = await ConversationSyncEngine.shared.syncSinceLastCheckpoint() }
    ) {
        self.reconnections = reconnections
        self.sleep = sleep
        self.catchUp = catchUp
    }

    /// À appeler AVANT de rebâtir les sockets : leur reconnexion rattrape la liste, et le filet se retire devant elle.
    func followReconnection() {
        cancel()
        reconnection = reconnections
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.cancel() }
        fallback = Task { [weak self, sleep] in
            guard await sleep(ResumeListCatchUp.reconnectionGrace), !Task.isCancelled else { return }
            await self?.playFallback()
        }
    }

    /// Les sockets sont restés ouverts (appel en cours) : aucune reconnexion ne viendra, le delta part sans attendre
    /// et sans retenir la suite de la reprise.
    func playNow() {
        cancel()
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
        await catchUp()
    }
}
