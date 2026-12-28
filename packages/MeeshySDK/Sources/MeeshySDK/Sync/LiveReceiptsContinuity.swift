import Foundation
import MeeshyCore

/// Quand un fil peut se relire sous `live-receipts` (#26651, contrat `packages/shared/types/live-receipts.ts`).
///
/// Sous cette capacité, la passerelle valide la fenêtre de messages SANS ses compteurs d'accusé : un accusé seul rend un
/// 304, et un 304 ne dit rien d'eux, la socket les tient (`read-status:updated`). Cela ne vaut que tant qu'elle les entend
/// tous. Un fil ne l'annonce donc qu'une fois lu EN ENTIER pendant la connexion en cours : une coupure, une nouvelle
/// connexion ou un départ en arrière-plan le fait relire une fois sans elle. Une lecture partie avant ne compte pas après,
/// ni une page qu'un accusé a doublée en route : elle vient d'effacer la coche qu'il a posée.
///
/// Même règle que `LiveReceiptsContinuity.kt` (Android), avec deux précisions. Une connexion ne compte qu'à
/// `authenticated` : avant, la socket n'a pas rejoint ses salles et un accusé peut encore se perdre. Et un fil dont aucun
/// accusé n'a bougé depuis sa lecture entière n'annonce rien : son ETag fort lui vaut déjà un 304.
public final class LiveReceiptsContinuity: Sendable {
    public static let shared = LiveReceiptsContinuity()

    /// Ce qu'une lecture sait de son fil en partant.
    struct Departure: Sendable, Equatable {
        fileprivate let epoch: Int
        fileprivate let heard: Int
        fileprivate let heardFromOthers: Int
    }

    private struct Receipts {
        /// Les accusés entendus pendant la connexion en cours, et ceux d'entre eux qui comptent sur MES messages.
        var heard = 0
        var heardFromOthers = 0
        /// `heard` au départ de la dernière lecture entière ; `nil` tant que le fil est à relire.
        var heardAtFullRead: Int?
        /// La date du dernier message où les accusés de chaque pair l'ont compté.
        var countedUpTo: [String: [ReadStatusReceipt.PeerAct: Date]] = [:]
        /// Le dernier résumé de chaque message, ma lecture comprise : l'appareil ne pose pas les comptes d'un message qui n'est
        /// pas le mien.
        var lastHeard: [String: ReadStatusSummary] = [:]
    }

    private struct State {
        var isHeld = false
        var epoch = 0
        var threads: [String: Receipts] = [:]

        mutating func restart(held: Bool) {
            isHeld = held
            epoch += 1
            threads = [:]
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

    /// Taire ses accusés, c'est ne plus voir ceux des autres (#25120) : la passerelle recompte tous mes fils sans qu'aucun
    /// accusé ne parte. Chacun se relit une fois en entier.
    func recounted() {
        state.mutate { $0.restart(held: $0.isHeld) }
    }

    /// Un accusé de ce fil vient d'arriver. À dire AVANT de l'écrire : une page qui se grave au même moment sait ainsi
    /// qu'elle a pu passer derrière lui. Ma propre lecture ne coche aucun de mes messages, mais elle change la page servie.
    public func heard(in threadId: String, fromMe: Bool) {
        state.mutate { known in
            known.threads[threadId, default: Receipts()].heard += 1
            guard !fromMe else { return }
            known.threads[threadId, default: Receipts()].heardFromOthers += 1
        }
    }

    /// `read-status:updated`. Mes propres réceptions n'apprennent rien : la passerelle me les rejoue à chaque entrée dans une
    /// salle. Un accusé sans dénominateur est son chemin d'erreur : quelqu'un a acquitté, et rien ne dit quoi.
    func heard(_ event: ReadStatusUpdateEvent, by act: ReadStatusReceipt.PeerAct?) {
        guard act != nil || event.type == "read" else { return }
        heard(in: event.conversationId, fromMe: act == nil)
        guard act != nil, event.summary.totalMembers <= 0 else { return }
        missedReceipts(in: event.conversationId)
    }

    /// L'accusé va se poser sur `messages`. S'il en laisse d'autres derrière lui, le fil se relit en entier.
    func placing(_ event: ReadStatusUpdateEvent, by act: ReadStatusReceipt.PeerAct?, on messages: [MeeshyMessage]) {
        let threadId = event.conversationId
        let peer = event.userId ?? event.participantId
        let counted = act.flatMap { peerCountedUpTo(peer, by: $0, in: threadId) }
        if ReadStatusReceipt.leavesOlderBehind(event.summary, by: act, peerCountedUpTo: counted, in: messages) {
            missedReceipts(in: threadId)
        }
        guard let messageId = event.summary.messageId else { return }
        state.mutate { known in
            var receipts = known.threads[threadId] ?? Receipts()
            let last = receipts.lastHeard.updateValue(event.summary, forKey: messageId)
            if let act, let reach = ReadStatusReceipt.reach(of: event.summary, by: act, since: last, in: messages) {
                receipts.countedUpTo[peer, default: [:]][act] = max(receipts.countedUpTo[peer]?[act] ?? reach, reach)
            }
            known.threads[threadId] = receipts
        }
    }

    /// Qui a lu un message l'a reçu : une lecture vaut aussi réception.
    private func peerCountedUpTo(_ peer: String, by act: ReadStatusReceipt.PeerAct, in threadId: String) -> Date? {
        state.read { known in
            let counted = known.threads[threadId]?.countedUpTo[peer]
            return [counted?[.read], act == .received ? counted?[.received] : nil].compactMap { $0 }.max()
        }
    }

    /// Un accusé de ce fil n'est pas arrivé en entier (`ReadStatusReceipt.leavesOlderBehind`), ou l'appareil ne tient plus
    /// ce qu'il en savait : il se relit en entier. Une lecture entière déjà partie a pu être servie avant : elle ne compte pas.
    public func missedReceipts(in threadId: String) {
        state.mutate { known in
            known.threads[threadId, default: Receipts()].heardFromOthers += 1
            known.threads[threadId]?.heardAtFullRead = nil
        }
    }

    /// Un accusé au moins a bougé depuis la lecture entière : l'ETag fort de celle-ci ne vaut plus, celui sans accusés si.
    func receiptsMovedSinceFullRead(of threadId: String) -> Bool {
        state.read { known in
            guard known.isHeld, let receipts = known.threads[threadId],
                  let atFullRead = receipts.heardAtFullRead else { return false }
            return receipts.heard > atFullRead
        }
    }

    /// À relever AVANT la requête, et à rendre après avoir gravé sa réponse.
    func departure(of threadId: String) -> Departure {
        state.read { known in
            let receipts = known.threads[threadId]
            return Departure(
                epoch: known.epoch, heard: receipts?.heard ?? 0, heardFromOthers: receipts?.heardFromOthers ?? 0
            )
        }
    }

    func readInFull(_ threadId: String, since departure: Departure) {
        state.mutate { known in
            guard known.isHeld, known.epoch == departure.epoch else { return }
            let isOvertaken = known.threads[threadId, default: Receipts()].heardFromOthers != departure.heardFromOthers
            known.threads[threadId, default: Receipts()].heardAtFullRead = isOvertaken ? nil : departure.heard
        }
    }

    /// Le corps entier sous la capacité (le contenu a bougé) pose aussi ses compteurs : doublé par un accusé, il se relit.
    private func servedInFullUnderTheCapability(_ threadId: String, since departure: Departure) {
        state.mutate { known in
            guard known.epoch == departure.epoch,
                  known.threads[threadId]?.heardFromOthers != departure.heardFromOthers else { return }
            known.threads[threadId]?.heardAtFullRead = nil
        }
    }
}

// MARK: - La lecture d'une fenêtre

extension LiveReceiptsContinuity {
    /// Lit la fenêtre récente d'un fil : sans la capacité tant qu'il n'a pas été lu en entier ou que rien n'a bougé depuis,
    /// avec elle ensuite. Sous elle, une page rejouée par un 304 porte des messages `receiptsAreLocal`, dont l'appelant
    /// garde les accusés.
    ///
    /// `read` demande la page ET la grave : la lecture n'est jugée qu'une fois écrite, sans quoi un accusé arrivé entre les
    /// deux serait effacé par elle sans que rien ne le dise.
    public func window(
        of threadId: String,
        isolation: isolated (any Actor)? = #isolation,
        _ read: () async throws -> MessagesAPIResponse
    ) async throws -> MessagesAPIResponse {
        let asked = departure(of: threadId)
        guard receiptsMovedSinceFullRead(of: threadId) else {
            let page = try await read()
            readInFull(threadId, since: asked)
            return page
        }
        let page = try await Self.$isHeldForThisRead.withValue(true) { try await read() }
        if page.data.contains(where: { !$0.receiptsAreLocal }) {
            servedInFullUnderTheCapability(threadId, since: asked)
        }
        return page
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
