import Foundation
import MeeshySDK

/// Ce qu'un accusé de lecture déclare : les messages affichés, chacun avec la langue où il l'a été, et le dernier du
/// fil s'il est atteint.
nonisolated struct ReadReceiptContent: Equatable, Sendable {
    let readings: Set<String>
    let caughtUpId: String?

    init(messageIds: [String]?, caughtUpId: String?, languages: ConsumedLanguages?) {
        readings = Set((messageIds ?? []).map { (id: String) -> String in
            guard let language = languages?.exceptions[id] ?? languages?.language else { return id }
            return "\(id)|\(language)"
        })
        self.caughtUpId = caughtUpId
    }

    /// Sans message ni frontière, l'accusé veut dire « tout ce qui précède » : il ne se compare à aucun autre.
    var isOpenEnded: Bool { readings.isEmpty && caughtUpId == nil }
}

/// Inscrit un accusé que la passerelle vient d'accepter.
typealias ReadReceiptConfirmation = @MainActor (ReadReceiptContent) async -> Void

/// Les accusés de lecture que la passerelle a ACCEPTÉS, fil par fil, pour le compte actif (#26650).
///
/// Rouvrir un fil redit le même accusé et la passerelle n'en retient rien : `readAt` ne s'y écrit qu'une fois. Un
/// accusé encore en file n'entre pas ici, il peut échouer. Chaque message est retenu, pas la seule frontière : un
/// message survolé n'a jamais été déclaré lu, et son expéditeur attend encore l'accusé.
///
/// Tenue dans les préférences de l'app : des identifiants et des codes de langue, aucun texte. La table des messages les
/// garde déjà en colonnes lisibles (`serverId`, `conversationId`, `originalLanguage`) ; la déconnexion vide les deux.
protocol ConfirmedReadReceiptsProviding {
    func covers(_ receipt: ReadReceiptContent, in conversationId: String) -> Bool
    func confirm(_ receipt: ReadReceiptContent, in conversationId: String)
    func forget(_ conversationId: String)
}

final class ConfirmedReadReceipts: ConfirmedReadReceiptsProviding {
    // Même garde que les autres classes MainActor du dépôt (SE-0466, iOS 26.1).
    nonisolated deinit {}

    static let shared = ConfirmedReadReceipts()
    static let threadCapacity = 40
    static let readingCapacity = 60
    static let storageKey = "meeshy.read-receipts.confirmed.v1"

    private nonisolated struct ReadThread: Codable {
        let conversationId: String
        let caughtUpId: String?
        let readings: Set<String>
    }

    private nonisolated struct Memory: Codable {
        let account: String
        let threads: [ReadThread]
    }

    private let defaults: UserDefaults
    private let account: @MainActor () -> String?
    private var memory: Memory?
    private var forgets: [String: Int] = [:]

    init(
        defaults: UserDefaults = .standard,
        account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId }
    ) {
        self.defaults = defaults
        self.account = account
        memory = defaults.data(forKey: Self.storageKey).flatMap { try? JSONDecoder().decode(Memory.self, from: $0) }
    }

    func covers(_ receipt: ReadReceiptContent, in conversationId: String) -> Bool {
        guard !receipt.isOpenEnded, let known = threads.first(where: { $0.conversationId == conversationId }) else { return false }
        let frontierIsKnown = receipt.caughtUpId == nil || receipt.caughtUpId == known.caughtUpId
        return frontierIsKnown && receipt.readings.isSubset(of: known.readings)
    }

    /// À prendre au DÉPART d'un accusé. Sa réponse peut revenir sous un autre compte, ou après qu'une réouverture a
    /// trouvé le fil non lu : elle n'inscrit alors rien, et la lecture se redira.
    func departing(from conversationId: String) -> ReadReceiptConfirmation {
        let owner = account()
        let forgotten = forgets[conversationId]
        return { receipt in
            guard self.account() == owner, self.forgets[conversationId] == forgotten else { return }
            self.confirm(receipt, in: conversationId)
        }
    }

    /// Les identifiants suivent l'ordre d'écriture des messages : la borne garde les plus récents, ceux qu'une
    /// réouverture remontre.
    func confirm(_ receipt: ReadReceiptContent, in conversationId: String) {
        guard !receipt.isOpenEnded else { return }
        let known = threads.first { $0.conversationId == conversationId }
        let readings = receipt.readings.union(known?.readings ?? []).sorted().suffix(Self.readingCapacity)
        let updated = ReadThread(
            conversationId: conversationId, caughtUpId: receipt.caughtUpId ?? known?.caughtUpId, readings: Set(readings)
        )
        let others = threads.filter { $0.conversationId != conversationId }
        store(Array(([updated] + others).prefix(Self.threadCapacity)))
    }

    func forget(_ conversationId: String) {
        forgets[conversationId, default: 0] += 1
        let others = threads.filter { $0.conversationId != conversationId }
        guard others.count < threads.count else { return }
        store(others)
    }

    /// La déconnexion n'en laisse rien sur l'appareil.
    func purge() {
        memory = nil
        defaults.removeObject(forKey: Self.storageKey)
    }

    private var threads: [ReadThread] {
        guard let memory, memory.account == account() else { return [] }
        return memory.threads
    }

    private func store(_ threads: [ReadThread]) {
        guard let owner = account() else { return }
        let updated = Memory(account: owner, threads: threads)
        memory = updated
        guard let data = try? JSONEncoder().encode(updated) else { return }
        defaults.set(data, forKey: Self.storageKey)
    }
}
