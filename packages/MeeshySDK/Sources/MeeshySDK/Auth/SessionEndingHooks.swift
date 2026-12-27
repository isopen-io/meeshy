import Foundation

/// Ce qui doit se défaire SOUS la session qui finit, avant que ses identifiants ne s'effacent (#17143) : retirer du
/// serveur un jeton de push attaché à l'appareil, par exemple — sans quoi le compte suivant hériterait des réveils du
/// précédent. `AuthManager` les attend au début d'une déconnexion, bornés par `timeout` : un réseau lent ne retient
/// jamais la sortie.
@MainActor
public final class SessionEndingHooks {
    public typealias Hook = @MainActor @Sendable () async -> Void

    public static let shared = SessionEndingHooks()

    /// Le compte quitte l'écran en GARDANT sa session (changement de compte, ajout d'un compte) : ce qui doit partir
    /// sous son jeton avant qu'il ne s'efface (#23677). Distinct de `shared`, qui défait ce que seule une session FINIE perd.
    public static let suspending = SessionEndingHooks(timeout: 3)

    private let timeout: TimeInterval
    private var hooks: [Hook] = []

    nonisolated deinit {}

    public init(timeout: TimeInterval = 4) {
        self.timeout = timeout
    }

    public func add(_ hook: @escaping Hook) {
        hooks.append(hook)
    }

    /// Ce qu'un crochet annulé a pour se défaire. Au-delà, sourd à l'annulation, il finit seul (#23677).
    private nonisolated static let grace: Duration = .milliseconds(500)

    /// Les crochets tournent dans l'ordre ; passé `timeout`, ils sont annulés (une requête réseau en vol s'interrompt)
    /// et la déconnexion continue, même si l'un d'eux n'entend pas l'annulation.
    func runAll() async {
        let pending = hooks
        guard !pending.isEmpty else { return }
        let limit = timeout
        let work = Task { @MainActor in
            for hook in pending { await hook() }
        }
        let end = Self.end(of: work, cancelledAfter: limit)
        // Une tâche à part : l'annulation de l'appelant ne fait pas sauter ce qui doit partir sous son jeton.
        await Task { for await _ in end {} }.value
    }

    /// Se ferme quand le travail finit, ou un court instant après son annulation. Le délai vit HORS de l'acteur
    /// principal : la tâche naît d'un contexte non isolé, donc sur l'exécuteur concurrent, et n'attend jamais que
    /// l'acteur principal se libère pour annuler le travail (6 s mesurées en CI pour 0,05 s quand elle l'attendait).
    /// Elle hérite de la priorité de l'appelant, ce qu'une tâche détachée perdrait.
    private nonisolated static func end(of work: Task<Void, Never>, cancelledAfter limit: TimeInterval) -> AsyncStream<Void> {
        AsyncStream { continuation in
            let watchdog = Task {
                do {
                    try await Task.sleep(for: .seconds(limit))
                    work.cancel()
                    try await Task.sleep(for: grace)
                } catch {}
                continuation.finish()
            }
            Task {
                await work.value
                watchdog.cancel()
                continuation.finish()
            }
        }
    }
}
