import Foundation
import MeeshyCore

/// Quand un fil peut se relire sous `live-receipts` (#26651, contrat `packages/shared/types/live-receipts.ts`).
///
/// Sous cette capacité, la passerelle valide la fenêtre de messages SANS ses compteurs d'accusé : un accusé seul rend un
/// 304, et un 304 ne dit rien d'eux, la socket les tient (`read-status:updated`). Cela ne vaut que tant qu'elle les entend
/// tous. Un fil ne l'annonce donc qu'une fois lu EN ENTIER pendant la connexion en cours : une coupure, une nouvelle
/// connexion ou un départ en arrière-plan le fait relire une fois sans elle. Une lecture partie avant ne compte pas après.
///
/// Même règle que `LiveReceiptsContinuity.kt` (Android). Ici une connexion ne compte qu'à `authenticated` : avant, la
/// socket n'a pas rejoint ses salles et un accusé peut encore se perdre.
public final class LiveReceiptsContinuity: Sendable {
    public static let shared = LiveReceiptsContinuity()

    private struct State {
        var isHeld = false
        var epoch = 0
        var readInFull: Set<String> = []

        mutating func restart(held: Bool) {
            isHeld = held
            epoch += 1
            readInFull = []
        }
    }

    private let state = Locked(State())

    /// Vrai le temps d'une lecture que la socket complète. `MessageService.list` le lit, et lui seul : les autres requêtes
    /// de la même tâche (identités, jeton) n'annoncent rien.
    @TaskLocal private static var isHeldForThisRead = false

    public init() {}

    /// La socket est authentifiée, ses salles rejointes : la première fois ou de nouveau.
    public func connected() {
        state.mutate { $0.restart(held: true) }
    }

    public func interrupted() {
        state.mutate { $0.restart(held: false) }
    }

    /// L'app quitte le premier plan. La socket peut survivre (appel en cours, retour immédiat) : elle reste tenue, mais
    /// chaque fil se relit une fois en entier.
    public func leftForeground() {
        state.mutate { $0.restart(held: $0.isHeld) }
    }

    /// Un accusé de ce fil n'est pas arrivé en entier (`ReadStatusReceipt.leavesOlderBehind`). L'époque avance aussi : une
    /// lecture entière déjà partie a pu être servie avant lui.
    public func missedReceipts(in threadId: String) {
        state.mutate { known in
            known.epoch += 1
            known.readInFull.remove(threadId)
        }
    }

    /// À relever AVANT la requête, et à rendre à `readInFull` après sa réponse.
    public func epoch() -> Int {
        state.read { $0.epoch }
    }

    public func mayRevalidateConditionally(_ threadId: String) -> Bool {
        state.read { $0.isHeld && $0.readInFull.contains(threadId) }
    }

    public func readInFull(_ threadId: String, epoch: Int) {
        state.mutate { known in
            guard known.isHeld, known.epoch == epoch else { return }
            known.readInFull.insert(threadId)
        }
    }
}

// MARK: - La lecture d'une fenêtre

extension LiveReceiptsContinuity {
    /// Lit la fenêtre récente d'un fil : sans la capacité tant qu'il n'a pas été lu en entier, avec elle ensuite. Sous
    /// elle, une page rejouée par un 304 porte des messages `receiptsAreLocal`, dont l'appelant garde les accusés.
    public func window(
        of threadId: String,
        isolation: isolated (any Actor)? = #isolation,
        _ read: () async throws -> MessagesAPIResponse
    ) async throws -> MessagesAPIResponse {
        let asked = epoch()
        guard mayRevalidateConditionally(threadId) else {
            let page = try await read()
            readInFull(threadId, epoch: asked)
            return page
        }
        return try await Self.$isHeldForThisRead.withValue(true) { try await read() }
    }

    /// La requête de la fenêtre elle-même : elle porte la capacité si la lecture en cours la permet.
    static func announcingIfHeld(
        isolation: isolated (any Actor)? = #isolation,
        _ request: () async throws -> MessagesAPIResponse
    ) async throws -> MessagesAPIResponse {
        guard isHeldForThisRead else { return try await request() }
        return try await ClientCapabilities.announcing(.liveReceipts) { try await request() }
    }
}
