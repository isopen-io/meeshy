import Foundation

/// Les sessions Kernel vues de cette app (#22782). Une app tuée laisse la sienne ouverte côté serveur, et le jeton, gardé
/// en mémoire seulement, est perdu : la première ouverture de CHAQUE compte après un lancement le dit, et la passerelle
/// referme alors ses sessions. Les ouvertures suivantes se taisent, car une app en tient plusieurs à la fois.
actor KernelOpenings {
    static let shared = KernelOpenings()

    private struct Place {
        /// La première ouverture est partie, ou a abouti.
        var isTaken = false
        /// Une ouverture a abouti : une session vit, que plus aucune annonce ne doit refermer.
        var hasOpened = false
    }

    private var places: [String?: Place] = [:]
    /// Les révocations qui n'ont pas abouti depuis le lancement : chacune laisse une session s'éteindre seule.
    private(set) var unrevoked = 0

    func recordUnrevoked() { unrevoked += 1 }

    /// `true` pour la première ouverture de ce compte seulement. Échouée, elle rend sa place à la suivante (`giveBack`).
    func take(for account: String?) -> Bool {
        defer { places[account, default: Place()].isTaken = true }
        return !places[account, default: Place()].isTaken
    }

    func recordOpened(for account: String?) { places[account, default: Place()].hasOpened = true }

    /// Sans effet si une autre ouverture a réussi entre-temps : l'annonce suivante refermerait sa session.
    func giveBack(for account: String?) {
        guard !places[account, default: Place()].hasOpened else { return }
        places[account, default: Place()].isTaken = false
    }

    /// Joue une ouverture en lui disant si elle est la première de ce compte.
    nonisolated func opening<Grant: Sendable>(for account: String?, _ open: (_ first: Bool) async throws -> Grant) async throws -> Grant {
        let first = await take(for: account)
        do {
            let grant = try await open(first)
            await recordOpened(for: account)
            return grant
        } catch {
            if first { await giveBack(for: account) }
            throw error
        }
    }
}
