import Foundation

/// Mène plusieurs travaux de front, `limit` au plus à la fois, dans l'ordre reçu : une sélection de dix vidéos ne
/// se décode pas en entier dans la mémoire, et une pièce lente n'arrête pas les suivantes.
///
/// Des tâches qui se partagent une file, plutôt qu'un `withTaskGroup` : ses enfants `@MainActor` butent sur le
/// vérificateur d'isolation par régions (voir `BoundedAsyncResolution`). Annuler l'appelant arrête la file ; le
/// travail en cours reçoit l'annulation.
public enum BoundedParallel {

    /// Ce qui se prépare de front quand chaque travail tient un média en mémoire.
    public static let mediaLimit = 3

    @MainActor
    public static func forEach<Item>(_ items: [Item], limit: Int = mediaLimit,
                                     _ work: @escaping @MainActor (Item) async -> Void) async {
        let line = BoundedParallelLine(items)
        let workers = (0..<min(max(limit, 1), items.count)).map { _ in
            Task { @MainActor in
                while !Task.isCancelled, let item = line.next() { await work(item) }
            }
        }
        await withTaskCancellationHandler {
            for worker in workers { await worker.value }
        } onCancel: {
            workers.forEach { $0.cancel() }
        }
    }

    /// Résout de front, remet dans l'ordre reçu. Un résultat prêt attend que les précédents soient remis avant que sa
    /// place ne serve au suivant : `limit` résultats au plus sont tenus en mémoire.
    @MainActor
    public static func forEachInOrder<Item, Value>(_ items: [Item], limit: Int = mediaLimit,
                                                   resolve: @escaping @MainActor (Item) async -> Value,
                                                   deliver: @escaping @MainActor (Item, Value) -> Void) async {
        let turn = BoundedParallelTurn()
        await forEach(Array(items.indices), limit: limit) { index in
            let value = await resolve(items[index])
            await turn.wait(for: index)
            deliver(items[index], value)
            turn.advance()
        }
    }
}

@MainActor
private final class BoundedParallelTurn {
    private var current = 0
    private var waiting: [Int: CheckedContinuation<Void, Never>] = [:]

    nonisolated deinit {}

    func wait(for index: Int) async {
        guard index != current else { return }
        await withCheckedContinuation { waiting[index] = $0 }
    }

    func advance() {
        current += 1
        waiting.removeValue(forKey: current)?.resume()
    }
}

/// Le même plafond pour des travaux lancés un à un, chacun de son côté : au-delà des places libres, chacun attend
/// son tour, dans l'ordre d'arrivée.
@MainActor
public final class BoundedLane {
    private var free: Int
    private var waiting: ArraySlice<CheckedContinuation<Void, Never>> = []

    public init(limit: Int = BoundedParallel.mediaLimit) { free = max(limit, 1) }

    nonisolated deinit {}

    public func run(_ work: @MainActor () async -> Void) async {
        if free > 0 {
            free -= 1
        } else {
            await withCheckedContinuation { waiting.append($0) }
        }
        await work()
        if let next = waiting.popFirst() { next.resume() } else { free += 1 }
    }
}

@MainActor
private final class BoundedParallelLine<Item> {
    private var waiting: ArraySlice<Item>

    init(_ items: [Item]) { waiting = items[...] }

    nonisolated deinit {}

    func next() -> Item? { waiting.popFirst() }
}
