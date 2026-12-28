import Foundation
import MeeshySDK

/// Les relectures du tray de stories, une à la fois, et ce que chacune demande (#26655).
///
/// Même règle que le web (`stories-delta.ts`) : par différence, et en entier quand la dernière lecture entière date. Un
/// delta ne dit ni une story sortie de mon audience, ni une vue faite sur un autre appareil, ni le compte de vues de mes
/// stories (`postCounters.ts` l'écrit sans dater la story) : la lecture entière les rend.
@MainActor
final class StoryTrayReads {
    nonisolated deinit {}

    typealias Read = @MainActor () async -> Void

    /// Une lecture entière vaut la fenêtre de fraîcheur du cache, qu'elle est seule à réarmer.
    static let fullReadInterval: TimeInterval = CachePolicy.stories.staleTTL ?? 5 * 60
    /// Plus court quand une de MES stories est en ligne : on revient voir combien l'ont regardée.
    static let ownCountsInterval: TimeInterval = 60

    /// Fin du dernier delta abouti et entier.
    private(set) var settledAt: Date?
    /// Départ de la dernière lecture entière aboutie ; `nil` au lancement, le tray gardé n'ayant jamais été relu ici.
    private(set) var fullReadAt: Date?
    /// Le lecteur est ouvert : rien n'y bouge (#24812). Une lecture entière en retirerait la story ouverte par un lien,
    /// qui vit hors du tray servi, et le lecteur se fermerait.
    var isReaderOpen = false
    var isReadingDelta: Bool { reread != nil }
    private var reread: Task<Void, Never>?
    /// La socket est revenue pendant une relecture partie avant elle : une autre doit suivre.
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

    func fullSettled(at date: Date = Date()) { fullReadAt = date }

    /// D'où repart la prochaine relecture ; `nil`, elle est entière.
    func deltaCursor(in groups: [StoryGroup], readerId: String?) -> Date? {
        let mineIsOnline = groups.contains { $0.id == readerId && !$0.isFullyExpired() }
        let interval = mineIsOnline ? Self.ownCountsInterval : Self.fullReadInterval
        guard isReaderOpen || isRecent(fullReadAt, within: interval) else { return nil }
        return StoryViewModel.deltaSince(for: groups)
    }

    /// Un cache périmé vient d'être servi : au plus une relecture par fenêtre de fraîcheur, et une seule à la fois.
    func revalidate(_ read: @escaping Read) {
        let owesFullRead = !isReaderOpen && !isRecent(fullReadAt, within: Self.fullReadInterval)
        guard reread == nil, owesFullRead || !isRecent(settledAt, within: Self.fullReadInterval) else { return }
        start(read)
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
        start(read)
    }

    /// Le geste relit toujours ; une relecture déjà partie est la sienne, et il en attend la fin.
    func refresh(_ read: @escaping Read) async {
        await (reread ?? start(read)).value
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

    private func isRecent(_ date: Date?, within interval: TimeInterval) -> Bool {
        guard let date else { return false }
        return (0..<interval).contains(Date().timeIntervalSince(date))
    }

    @discardableResult
    private func start(_ read: @escaping Read) -> Task<Void, Never> {
        let task = Task {
            await read()
            self.rereadEnded()
        }
        reread = task
        return task
    }

    private func rereadEnded() {
        reread = nil
        guard let owed = owedCatchUp else { return }
        owedCatchUp = nil
        start(owed)
    }
}

extension StoryViewModel {
    var readerId: String? { AuthManager.shared.currentUser?.id }

    func revalidateTray() {
        trayReads.revalidate { [weak self] in await self?.rereadTray() }
    }

    /// Le curseur se dérive au départ de la relecture : il reflète ce que le tray détient à cet instant.
    func rereadTray() async {
        await fetchStoriesFromNetwork(deltaSince: trayReads.deltaCursor(in: storyGroups, readerId: readerId))
    }

    /// Une lecture partie sous un compte ne se range pas chez celui qui lit ensuite : le cache du tray n'a qu'une clé.
    func isStillRead(by reader: String?) -> Bool { reader == nil || reader == readerId }
}
