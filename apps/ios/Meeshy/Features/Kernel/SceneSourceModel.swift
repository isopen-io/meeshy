import Foundation
import MeeshySDK

/// Les médias de mes scènes déjà servis, par compte et par genres (#22448) :
/// rouvrir l'onglet ou revenir sur une puce sert ce qu'on a déjà vu, sans
/// squelette, pendant que la relecture passe. Un autre compte ne lit jamais
/// la liste du précédent ; sans compte, rien ne se sert ni ne se garde.
@MainActor
final class SceneMediaCache {
    // iOS 26.1 : deinit synthétisée ISOLÉE → double-free au démontage hors d'une tâche.
    nonisolated deinit {}
    static let shared = SceneMediaCache()

    private var entries: [String: [KernelService.SceneMedia]] = [:]

    func items(kinds: [KernelService.SceneKind], owner: String?) -> [KernelService.SceneMedia]? {
        Self.key(kinds: kinds, owner: owner).flatMap { entries[$0] }
    }

    func store(_ items: [KernelService.SceneMedia], kinds: [KernelService.SceneKind], owner: String?) {
        guard let key = Self.key(kinds: kinds, owner: owner) else { return }
        entries[key] = items
    }

    private static func key(kinds: [KernelService.SceneKind], owner: String?) -> String? {
        guard let owner, !owner.isEmpty else { return nil }
        return owner + "|" + kinds.map(\.rawValue).joined(separator: ",")
    }
}

/// **Mes scènes, lues pour une puce** (#22448) — la seule source des vues de
/// scènes, en feuille comme dans le panneau. Le cache d'abord ; la relecture
/// garde ce qui est servi ; une réponse ne s'écrit QUE pour les genres encore
/// montrés — un « Réessayer » lancé sur une puce quittée ne peint jamais la
/// suivante. Les mois sont calculés une fois par réponse, jamais par rendu.
@MainActor
final class SceneSourceModel: ObservableObject {
    nonisolated deinit {}
    /// Un genre, et la recherche dans le texte des publications (`nil` : toutes).
    typealias Fetch = @concurrent @Sendable (KernelService.SceneKind, String?) async throws -> [KernelService.SceneMedia]

    @Published private(set) var phase: SourcesPhase<KernelService.SceneMedia> = .initial
    @Published private(set) var months: [MeeshySpaceMonth] = []
    /// La recherche à laquelle `months` RÉPOND (vide : toutes) ; la vue ne refiltre jamais cette réponse.
    @Published private(set) var servedQuery = ""
    /// Les scènes que l'appui long offre au Kernel, indexées par publication (K4 · D).
    private(set) var keepable: [String: MeeshySpaceSection] = [:]
    private(set) var kinds: [KernelService.SceneKind] = []
    /// La recherche demandée ; vide, toutes les publications.
    private(set) var query = ""
    private let fetch: Fetch
    private let cache: SceneMediaCache
    private let owner: () -> String?

    init(fetch: @escaping Fetch = { try await KernelService.shared.sceneMedia(kind: $0, cursor: nil, query: $1).items },
         cache: SceneMediaCache = .shared,
         owner: @escaping () -> String? = { AuthManager.shared.currentUser?.id }) {
        self.fetch = fetch
        self.cache = cache
        self.owner = owner
    }

    /// Montre `kinds` : le cache tout de suite s'il en a, le squelette sinon, puis la relecture. Une recherche
    /// garde ce qui est montré (la vue le filtre sous le doigt) et relit la passerelle avec `q`.
    func show(_ kinds: [KernelService.SceneKind], query: String = "") async {
        let needle = query.trimmingCharacters(in: .whitespaces)
        let sameKinds = kinds == self.kinds
        self.kinds = kinds
        self.query = needle
        if needle.isEmpty || !sameKinds {
            apply(cache.items(kinds: kinds, owner: owner()).map { .loaded($0) } ?? .initial, answering: "")
        }
        await load()
    }

    /// « Réessayer » : relire les genres montrés.
    func reload() async {
        await load()
    }

    private func load() async {
        let requested = kinds
        let needle = query
        let reader = owner()
        if case .failed = phase { apply(.initial) }
        let fetch = fetch
        // Une page d'une AUTRE recherche ne reste pas sous une relecture en échec : on la croirait sa réponse.
        guard let next = await SourcesFetch.outcome(previous: phase, keepsServed: needle == servedQuery, {
            try await MeeshySpaceScenes.load(kinds: requested) { try await fetch($0, needle.isEmpty ? nil : needle) }
        }) else { return }
        if needle.isEmpty, case .loaded(let items) = next { cache.store(items, kinds: requested, owner: reader) }
        guard requested == kinds, needle == query else { return }
        apply(next, answering: needle)
    }

    private func apply(_ next: SourcesPhase<KernelService.SceneMedia>, answering needle: String? = nil) {
        if let needle, case .loaded = next { servedQuery = needle }
        let grouped = MeeshySpaceSections.months(next.items)
        keepable = PublicationKernelKeep.keepableScenes(grouped)
        phase = next
        months = grouped
    }
}
