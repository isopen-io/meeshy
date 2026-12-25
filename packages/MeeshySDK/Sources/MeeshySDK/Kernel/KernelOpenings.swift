import Foundation

/// Les sessions Kernel vues de cette app (#22782). Une app tuée laisse la sienne ouverte côté serveur, et le jeton, gardé
/// en mémoire seulement, est perdu : la première ouverture après un lancement le dit, et la passerelle referme alors ces
/// sessions. Les ouvertures suivantes se taisent, car une app en tient plusieurs à la fois.
final class KernelOpenings: @unchecked Sendable {
    static let shared = KernelOpenings()

    private let lock = NSLock()
    private var opened = false
    private var lost = 0

    /// Les révocations qui n'ont pas abouti depuis le lancement : chacune laisse une session s'éteindre seule.
    var unrevoked: Int { lock.withLock { lost } }

    func recordUnrevoked() { lock.withLock { lost += 1 } }

    /// Joue une ouverture en lui disant si elle est la première. Échouée, elle rend sa place à la suivante.
    func opening<Grant: Sendable>(_ open: (_ first: Bool) async throws -> Grant) async throws -> Grant {
        let first = lock.withLock {
            defer { opened = true }
            return !opened
        }
        do {
            return try await open(first)
        } catch {
            if first { lock.withLock { opened = false } }
            throw error
        }
    }
}
