import Foundation
import MeeshySDK

/// Les médias de mes scènes déjà servis, par compte et par genres (#22448) :
/// rouvrir l'onglet ou revenir sur une puce sert ce qu'on a déjà vu, sans
/// squelette, pendant que la relecture passe. Un autre compte ne lit jamais
/// la liste du précédent ; sans compte, rien ne se sert ni ne se garde.
/// Depuis #23119, la mémoire se double du disque : après un redémarrage, la
/// dernière liste connue (pages lues comprises) revient avant le réseau.
@MainActor
final class SceneMediaCache {
    // iOS 26.1 : deinit synthétisée ISOLÉE → double-free au démontage hors d'une tâche.
    nonisolated deinit {}
    static let shared = SceneMediaCache(persistence: SceneMediaDisk())

    private var entries: [String: [KernelService.SceneMedia]] = [:]
    /// La dernière relecture réussie de chaque liste, et les curseurs qu'elle a laissés (#23181).
    private var readings: [String: SceneReading] = [:]
    private let persistence: (any SceneMediaPersisting)?

    init(persistence: (any SceneMediaPersisting)? = nil) {
        self.persistence = persistence
    }

    func items(kinds: [KernelService.SceneKind], owner: String?) -> [KernelService.SceneMedia]? {
        Self.key(kinds: kinds, owner: owner).flatMap { entries[$0] }
    }

    /// La liste du disque, quand la mémoire n'en a pas (démarrage à froid). Elle remonte en mémoire.
    func restore(kinds: [KernelService.SceneKind], owner: String?) async -> [KernelService.SceneMedia]? {
        guard let key = Self.key(kinds: kinds, owner: owner), let persistence else { return nil }
        if let hit = entries[key] { return hit }
        switch await persistence.load(key) {
        case .fresh(let items, _), .stale(let items, _):
            entries[key] = items
            return items
        case .expired, .empty:
            return nil
        }
    }

    func store(_ items: [KernelService.SceneMedia], kinds: [KernelService.SceneKind], owner: String?) {
        guard let key = Self.key(kinds: kinds, owner: owner) else { return }
        entries[key] = items
    }

    /// Une relecture réussie, ses curseurs compris : un modèle remonté dans la fenêtre de fraîcheur la reprend.
    func markRefreshed(kinds: [KernelService.SceneKind], owner: String?, at date: Date,
                       cursors: [KernelService.SceneKind: String]) {
        guard let key = Self.key(kinds: kinds, owner: owner) else { return }
        readings[key] = SceneReading(at: date, cursors: cursors)
    }

    /// Les curseurs après une page suivante : la relecture garde son heure.
    func noteCursors(_ cursors: [KernelService.SceneKind: String], kinds: [KernelService.SceneKind], owner: String?) {
        guard let key = Self.key(kinds: kinds, owner: owner), let reading = readings[key] else { return }
        readings[key] = SceneReading(at: reading.at, cursors: cursors)
    }

    /// La relecture encore fraîche de cette liste, `nil` s'il faut relire.
    func freshReading(kinds: [KernelService.SceneKind], owner: String?, now: Date) -> SceneReading? {
        guard let key = Self.key(kinds: kinds, owner: owner), let reading = readings[key],
              SourcesFreshness.isFresh(refreshedAt: reading.at, now: now) else { return nil }
        return reading
    }

    /// Écrit sur le disque la liste gardée en mémoire pour ces genres, après qu'elle a été peinte.
    func persist(kinds: [KernelService.SceneKind], owner: String?) async {
        guard let key = Self.key(kinds: kinds, owner: owner), let items = entries[key], let persistence else { return }
        await persistence.save(items, for: key)
    }

    /// À la déconnexion : la mémoire et le disque oublient les scènes du compte sortant.
    func purge() async {
        entries = [:]
        readings = [:]
        await persistence?.purge()
    }

    private static func key(kinds: [KernelService.SceneKind], owner: String?) -> String? {
        guard let owner, !owner.isEmpty else { return nil }
        return owner + "|" + kinds.map(\.rawValue).joined(separator: ",")
    }
}

/// Une relecture réussie : son heure, et les curseurs des genres qui ont encore une page.
nonisolated struct SceneReading: Equatable, Sendable {
    let at: Date
    let cursors: [KernelService.SceneKind: String]
}

/// Les pages de mes scènes : une première page relue ne fait pas oublier les pages plus anciennes déjà lues,
/// sauf si elle se dit complète — alors elle fait foi.
nonisolated enum ScenePages {
    /// Le plafond de ce qui se garde (mémoire comme disque) : une quinzaine de pages.
    static let keptLimit = 600

    static func merge(fresh: [KernelService.SceneMedia], hasMore: Bool,
                      cached: [KernelService.SceneMedia]) -> [KernelService.SceneMedia] {
        guard hasMore, let oldest = fresh.map(\.origin.createdAt).min() else { return fresh }
        let known = Set(fresh.map(\.id))
        let older = cached.filter { !known.contains($0.id) && $0.origin.createdAt <= oldest }
        return Array((fresh + older).prefix(keptLimit))
    }

    /// Le curseur de la page suivante — `nil` quand la page est vide ou rend le curseur demandé : une sentinelle
    /// réapparue relirait sinon la même page sans fin (#23181).
    static func followingCursor(requested: String?, served: String?, pageCount: Int) -> String? {
        guard let served, pageCount > 0, served != requested else { return nil }
        return served
    }

    static func appending(_ page: [KernelService.SceneMedia], to items: [KernelService.SceneMedia]) -> [KernelService.SceneMedia] {
        let known = Set(items.map(\.id))
        return Array((items + page.filter { !known.contains($0.id) }).prefix(keptLimit))
    }
}

/// **Mes scènes, lues pour une puce** (#22448) — la seule source des vues de
/// scènes, en feuille comme dans le panneau. Le cache d'abord (mémoire, puis
/// disque) ; la relecture garde ce qui est servi ; une réponse ne s'écrit QUE
/// pour les genres encore montrés — un « Réessayer » lancé sur une puce quittée
/// ne peint jamais la suivante. Les mois sont calculés une fois par réponse,
/// jamais par rendu. Les pages suivantes se lisent au bout de la liste (#23119).
@MainActor
final class SceneSourceModel: ObservableObject {
    nonisolated deinit {}
    /// Un genre, et la recherche dans le texte des publications (`nil` : toutes).
    typealias Fetch = @concurrent @Sendable (KernelService.SceneKind, String?) async throws -> [KernelService.SceneMedia]
    /// Une page d'un genre : la recherche, le curseur (`nil` : la première), et le curseur de la suivante.
    typealias PageFetch = @concurrent @Sendable (KernelService.SceneKind, String?, String?) async throws
        -> ([KernelService.SceneMedia], String?)

    @Published private(set) var phase: SourcesPhase<KernelService.SceneMedia> = .initial
    @Published private(set) var months: [MeeshySpaceMonth] = []
    /// La recherche à laquelle `months` RÉPOND (vide : toutes) ; la vue ne refiltre jamais cette réponse.
    @Published private(set) var servedQuery = ""
    /// Un genre montré a encore une page à lire.
    @Published private(set) var hasMore = false
    private(set) var kinds: [KernelService.SceneKind] = []
    /// La recherche demandée ; vide, toutes les publications.
    private(set) var query = ""
    private var cursors: [KernelService.SceneKind: String] = [:]
    private var isLoadingMore = false
    private let page: PageFetch
    private let cache: SceneMediaCache
    private let owner: () -> String?
    private let now: () -> Date
    private let isOffered: () -> Bool

    init(page: @escaping PageFetch = { kind, query, cursor in
            let served = try await KernelService.shared.sceneMedia(kind: kind, cursor: cursor, query: query)
            return (served.items, served.nextCursor)
         },
         cache: SceneMediaCache = .shared,
         owner: @escaping () -> String? = { AuthManager.shared.currentUser?.id },
         now: @escaping () -> Date = { Date() },
         isOffered: @escaping () -> Bool = { GatewayCapabilityMemory.shared.isOffered(.mediaLibrary) }) {
        self.page = page
        self.cache = cache
        self.owner = owner
        self.now = now
        self.isOffered = isOffered
    }

    /// Une source sans pages : la première est la seule.
    convenience init(fetch: @escaping Fetch, cache: SceneMediaCache = .shared,
                     owner: @escaping () -> String? = { AuthManager.shared.currentUser?.id }) {
        self.init(page: { kind, query, _ in (try await fetch(kind, query), nil) }, cache: cache, owner: owner)
    }

    /// Le modèle d'une vue qui (re)monte (#23181) : la mémoire se sert AVANT le premier rendu — ni squelette ni
    /// clignotement — et `show` reprend de là.
    static func primed(_ kinds: [KernelService.SceneKind], cache: SceneMediaCache = .shared,
                       owner: @escaping () -> String? = { AuthManager.shared.currentUser?.id }) -> SceneSourceModel {
        let model = SceneSourceModel(cache: cache, owner: owner)
        if let remembered = cache.items(kinds: kinds, owner: owner()) {
            model.kinds = kinds
            model.apply(.loaded(remembered), answering: "")
        }
        return model
    }

    /// Montre `kinds` : le cache tout de suite s'il en a (la mémoire, sinon le disque), le squelette sinon, puis la
    /// relecture — sauf si la dernière a moins de quelques minutes (`SourcesFreshness`). Une recherche garde ce qui
    /// est montré (la vue le filtre sous le doigt) et relit la passerelle avec `q`.
    func show(_ kinds: [KernelService.SceneKind], query: String = "") async {
        let needle = query.trimmingCharacters(in: .whitespaces)
        let sameKinds = kinds == self.kinds
        self.kinds = kinds
        self.query = needle
        if needle.isEmpty || !sameKinds {
            let reader = owner()
            let remembered = cache.items(kinds: kinds, owner: reader)
            apply(remembered.map { .loaded($0) } ?? .initial, answering: "")
            if remembered == nil, let restored = await cache.restore(kinds: kinds, owner: reader),
               kinds == self.kinds, needle == self.query, phase.items.isEmpty {
                apply(.loaded(restored), answering: "")
            }
            if needle.isEmpty, !phase.items.isEmpty, let reading = cache.freshReading(kinds: kinds, owner: reader, now: now()) {
                cursors = reading.cursors
                hasMore = !reading.cursors.isEmpty
                return
            }
        }
        await load()
    }

    /// « Réessayer » : relire les genres montrés.
    func reload() async {
        await load()
    }

    /// Le bout de la liste est atteint : la page suivante de chaque genre qui en a une.
    func loadMore() async {
        guard hasMore, !isLoadingMore, case .loaded(let shown) = phase else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let requested = kinds
        let needle = query
        let pending = cursors.filter { requested.contains($0.key) }
        let page = page
        var added: [KernelService.SceneMedia] = []
        var next: [KernelService.SceneKind: String] = [:]
        for (kind, cursor) in pending {
            guard let served = try? await page(kind, needle.isEmpty ? nil : needle, cursor) else { next[kind] = cursor; continue }
            added += served.0
            if let following = ScenePages.followingCursor(requested: cursor, served: served.1, pageCount: served.0.count) {
                next[kind] = following
            }
        }
        guard requested == kinds, needle == query else { return }
        cursors = next
        hasMore = !next.isEmpty
        let merged = ScenePages.appending(added, to: shown)
        apply(.loaded(merged), answering: needle)
        guard needle.isEmpty else { return }
        let reader = owner()
        cache.store(merged, kinds: requested, owner: reader)
        cache.noteCursors(next, kinds: requested, owner: reader)
        await cache.persist(kinds: requested, owner: reader)
    }

    private func load() async {
        let requested = kinds
        let needle = query
        let reader = owner()
        let cached = phase.items
        if case .failed = phase { apply(.initial) }
        let page = page
        let collected = SceneCursorBox()
        // Une page d'une AUTRE recherche ne reste pas sous une relecture en échec : on la croirait sa réponse.
        guard var next = await SourcesFetch.outcome(previous: phase, keepsServed: needle == servedQuery, {
            try await MeeshySpaceScenes.load(kinds: requested) { kind in
                let served = try await page(kind, needle.isEmpty ? nil : needle, nil)
                await collected.note(kind, ScenePages.followingCursor(requested: nil, served: served.1, pageCount: served.0.count))
                return served.0
            }
        }) else { return }
        if case .failed = next, !isOffered() { next = .absent }
        let nextCursors = await collected.cursors
        let shown = Self.merging(next, cached: needle.isEmpty ? cached : [], hasMore: !nextCursors.isEmpty)
        let keeps = needle.isEmpty && { if case .loaded = shown { return true } else { return false } }()
        if keeps {
            cache.store(shown.items, kinds: requested, owner: reader)
            cache.markRefreshed(kinds: requested, owner: reader, at: now(), cursors: nextCursors)
        }
        if requested == kinds, needle == query {
            if case .loaded = shown { cursors = nextCursors; hasMore = !nextCursors.isEmpty }
            apply(shown, answering: needle)
        }
        if keeps { await cache.persist(kinds: requested, owner: reader) }
    }

    private static func merging(_ next: SourcesPhase<KernelService.SceneMedia>, cached: [KernelService.SceneMedia],
                                hasMore: Bool) -> SourcesPhase<KernelService.SceneMedia> {
        guard case .loaded(let fresh) = next else { return next }
        return .loaded(ScenePages.merge(fresh: fresh, hasMore: hasMore, cached: cached))
    }

    private func apply(_ next: SourcesPhase<KernelService.SceneMedia>, answering needle: String? = nil) {
        if let needle, case .loaded = next { servedQuery = needle }
        let grouped = MeeshySpaceSections.months(next.items)
        phase = next
        months = grouped
    }
}

/// Les curseurs rendus par les genres lus en parallèle.
private actor SceneCursorBox {
    private(set) var cursors: [KernelService.SceneKind: String] = [:]
    func note(_ kind: KernelService.SceneKind, _ cursor: String?) { cursors[kind] = cursor }
}
