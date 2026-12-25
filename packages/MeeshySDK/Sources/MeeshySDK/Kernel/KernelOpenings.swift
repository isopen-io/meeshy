import Foundation

/// Les sessions Kernel vues de cette app (#22782). Une app tuée laisse la sienne ouverte côté serveur, et le jeton, gardé
/// en mémoire seulement, est perdu : la première ouverture après un lancement le dit, et la passerelle referme alors ces
/// sessions. Les ouvertures suivantes se taisent, car une app en tient plusieurs à la fois.
actor KernelOpenings {
    static let shared = KernelOpenings()

    private var opened = false
    /// Les révocations qui n'ont pas abouti depuis le lancement : chacune laisse une session s'éteindre seule.
    private(set) var unrevoked = 0

    func recordUnrevoked() { unrevoked += 1 }

    /// `true` pour la première ouverture seulement. Échouée, elle rend sa place à la suivante (`giveBack`).
    func take() -> Bool {
        defer { opened = true }
        return !opened
    }

    func giveBack() { opened = false }

    /// Joue une ouverture en lui disant si elle est la première.
    nonisolated func opening<Grant: Sendable>(_ open: (_ first: Bool) async throws -> Grant) async throws -> Grant {
        let first = await take()
        do {
            return try await open(first)
        } catch {
            if first { await giveBack() }
            throw error
        }
    }
}
