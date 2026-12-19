import Combine
import Foundation
import MeeshySDK

/// LES PUBLICATIONS D'UN CADRE (#21324, vues P3 et P4) : celles des épingles, ou celles d'une zone touchée.
///
/// - Cache d'abord : un cadre déjà connu de la session se montre dans le tour du geste, avec le point consenti de
///   chaque publication ; le réseau revalide après. La mémoire est celle de la carte, jamais le cache de l'écran
///   « À proximité ».
/// - Un glisser ne part qu'une fois, sur le dernier cadre, après le calme.
/// - Une réponse qui arrive pour un cadre qui n'est plus le courant ne se publie pas et ne se garde pas.
/// - Un échec garde ce qui est montré et le dit ; hors ligne, rien ne part.
/// - Une seule page, la plus proche du centre : c'est pourquoi les épingles une à une cèdent aux épingles de zone sur
///   une vue large (`UnifiedMapPublicationPins.maxRadiusKm`). La liste, elle, lit cette page à toute échelle.
@MainActor
final class UnifiedMapPublicationsLoader: ObservableObject {
    static let calm: Duration = .milliseconds(600)

    @Published private(set) var posts: [NearbyPost] = []
    @Published private(set) var state: LoadState = .idle

    private let service: NearbyDiscoveryServiceProviding
    private let store: UnifiedMapPublicationsStore
    private let calm: Duration
    private var frame: UnifiedMapFrame?
    private var generation = 0
    private var pending: Task<Void, Never>?

    nonisolated deinit {}

    init(
        service: NearbyDiscoveryServiceProviding = NearbyDiscoveryService.shared,
        store: UnifiedMapPublicationsStore,
        calm: Duration = UnifiedMapPublicationsLoader.calm
    ) {
        self.service = service
        self.store = store
        self.calm = calm
    }

    /// Le cadre visible a bougé.
    func frameChanged(_ frame: UnifiedMapFrame, isOffline: Bool) {
        let generation = adopt(frame)
        guard !isOffline else {
            state = .offline
            return
        }
        let calm = self.calm
        pending = Task { [weak self] in
            do {
                try await Task.sleep(for: calm)
            } catch {
                return
            }
            await self?.fetch(frame, generation: generation)
        }
    }

    /// Demande ce cadre tout de suite, sans attendre le calme : une zone touchée.
    func load(_ frame: UnifiedMapFrame, isOffline: Bool) async {
        let generation = adopt(frame)
        guard !isOffline else {
            state = .offline
            return
        }
        await fetch(frame, generation: generation)
    }

    /// Redemande le cadre courant : « Réessayer », et le retour du réseau.
    func reload(isOffline: Bool) async {
        guard let frame else { return }
        await load(frame, isOffline: isOffline)
    }

    /// Plus rien à montrer : la zone est refermée, ou les épingles ne se montrent plus. Une réponse en route se perd.
    func clear() {
        pending?.cancel()
        pending = nil
        generation += 1
        frame = nil
        if !posts.isEmpty { posts = [] }
        if state != .idle { state = .idle }
    }

    // MARK: - Interne

    private func adopt(_ frame: UnifiedMapFrame) -> Int {
        pending?.cancel()
        pending = nil
        generation += 1
        self.frame = frame
        if let known = store.value(for: frame.cacheKey) {
            posts = known
            state = .cachedStale
        }
        return generation
    }

    private func fetch(_ frame: UnifiedMapFrame, generation: Int) async {
        guard generation == self.generation else { return }
        if posts.isEmpty { state = .loading }
        do {
            let page = try await service.nearby(
                latitude: frame.center.latitude,
                longitude: frame.center.longitude,
                radiusKm: NearbyDiscoveryQuery.clampedRadius(frame.radiusKm),
                cursor: 0,
                limit: NearbyDiscoveryQuery.maxLimit
            )
            guard generation == self.generation else { return }
            store.keep(page.data, for: frame.cacheKey)
            posts = page.data
            state = .loaded
        } catch {
            guard generation == self.generation else { return }
            state = .error(UnifiedMapLayer.publications.rawValue)
        }
    }
}
