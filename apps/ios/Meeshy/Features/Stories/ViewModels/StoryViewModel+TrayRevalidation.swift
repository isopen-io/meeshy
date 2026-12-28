import Foundation
import MeeshySDK

/// Les relectures du tray de stories, une à la fois (#26655).
///
/// Un delta ne réarme pas la fraîcheur du cache — seule la lecture complète fait sortir une story révoquée —, donc un
/// cache passé à `.stale` le reste : sans cette mémoire, chaque écran qui se monte relançait le même delta.
@MainActor
final class StoryTrayReads {
    nonisolated deinit {}

    typealias Read = @MainActor () async -> Void

    /// Fin du dernier delta abouti et entier.
    private(set) var settledAt: Date?
    private(set) var isReadingDelta = false
    /// La socket est revenue pendant un delta parti avant elle : un autre doit suivre.
    private var owedCatchUp: Read?
    private var fullRead: Task<Void, Never>?

    /// Un réseau qui bagotte ramène la socket plusieurs fois par minute : le premier retour lit tout de suite, les
    /// suivants partagent UNE lecture en fin de fenêtre.
    static let catchUpFloor: TimeInterval = 30
    private var lastCatchUpAt: Date?
    private var deferredRead: Read?
    private let now: () -> Date
    private let wait: @MainActor (TimeInterval) async -> Bool

    init(
        now: @escaping () -> Date = { Date() },
        wait: @escaping @MainActor (TimeInterval) async -> Bool = { await cancellableSleep(for: .seconds($0)) }
    ) {
        self.now = now
        self.wait = wait
    }

    func deltaSettled(at date: Date = Date()) { settledAt = date }

    /// Un cache périmé vient d'être servi : au plus un delta par fenêtre de fraîcheur, et un seul à la fois.
    func revalidate(_ read: @escaping Read) {
        guard !isReadingDelta, !isSettled(at: Date()) else { return }
        startDelta(read)
    }

    /// La socket revient d'une coupure, qui a pu taire des stories : la relecture part toujours — après celle en cours,
    /// et à la fin de la fenêtre quand une autre vient de partir. Jamais perdue.
    func catchUp(_ read: @escaping Read) {
        let instant = now()
        if let remaining = floorRemaining(at: instant) { return deferCatchUp(read, by: remaining) }
        lastCatchUpAt = instant
        guard !isReadingDelta else {
            owedCatchUp = read
            return
        }
        startDelta(read)
    }

    private func floorRemaining(at instant: Date) -> TimeInterval? {
        guard let lastCatchUpAt, instant >= lastCatchUpAt else { return nil }
        let remaining = Self.catchUpFloor - instant.timeIntervalSince(lastCatchUpAt)
        return remaining > 0 ? remaining : nil
    }

    private func deferCatchUp(_ read: @escaping Read, by remaining: TimeInterval) {
        let isAlreadyDue = deferredRead != nil
        deferredRead = read
        guard !isAlreadyDue else { return }
        Task { [weak self, wait] in
            guard await wait(remaining), let self, let read = self.deferredRead else { return }
            self.deferredRead = nil
            self.lastCatchUpAt = nil
            self.catchUp(read)
        }
    }

    /// Une lecture complète à la fois : un second appelant attend la première au lieu de la refaire.
    func full(_ read: @escaping Read) async {
        if let fullRead { return await fullRead.value }
        let task = Task { await read() }
        fullRead = task
        await task.value
        fullRead = nil
    }

    func waitForFullRead() async { await fullRead?.value }

    private func isSettled(at now: Date) -> Bool {
        guard let settledAt else { return false }
        return now.timeIntervalSince(settledAt) < (CachePolicy.stories.staleTTL ?? 0)
    }

    private func startDelta(_ read: @escaping Read) {
        isReadingDelta = true
        Task {
            await read()
            self.deltaEnded()
        }
    }

    private func deltaEnded() {
        isReadingDelta = false
        guard let owed = owedCatchUp else { return }
        owedCatchUp = nil
        startDelta(owed)
    }
}

extension StoryViewModel {
    func readFullTray() async {
        await trayReads.full {
            self.isLoading = true
            await self.fetchStoriesFromNetwork()
            self.isLoading = false
        }
    }

    func revalidateTray() {
        trayReads.revalidate { [weak self] in await self?.readTrayDelta() }
    }

    /// Le curseur se dérive au départ de la relecture : il reflète ce que le tray détient à cet instant.
    func readTrayDelta() async {
        await fetchStoriesFromNetwork(deltaSince: Self.deltaSince(for: storyGroups))
    }
}
