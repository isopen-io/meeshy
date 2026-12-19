import Combine
import Foundation
import MeeshySDK

/// LES CELLULES DE DENSITÉ DU CADRE VISIBLE (#21324, planche « performance »).
///
/// - Cache d'abord : la dernière densité de la session se peint à l'ouverture, un cadre déjà connu se peint dans le
///   tour du geste ; le réseau revalide après.
/// - Un glisser ne part qu'une fois, sur le dernier cadre, après le calme.
/// - Une réponse qui arrive pour un cadre qui n'est plus le courant ne se publie pas et ne se garde pas.
/// - Les cellules voyagent avec leur maille (`UnifiedMapDensityGrid`) : ce qui reste peint garde sa taille.
/// - Un échec garde ce qui est peint et le dit ; hors ligne, rien ne part.
@MainActor
final class UnifiedMapDensityLoader: ObservableObject {
    /// Le calme de la densité, plus long que celui des positions (300 ms) : un agrégat peut attendre la fin du geste.
    static let calm: Duration = .milliseconds(600)

    @Published private(set) var grid: UnifiedMapDensityGrid?
    @Published private(set) var state: LoadState

    var cells: [UnifiedMapDensityCell] { grid?.cells ?? [] }
    /// La maille des cellules PEINTES ; `nil` tant que rien n'est peint.
    var cellSize: NearbyDensityCellSize? { grid?.cellSize }

    private let service: NearbyDiscoveryServiceProviding
    private let store: UnifiedMapDensityStore
    private let calm: Duration
    private var frame: UnifiedMapFrame?
    private var generation = 0
    private var pending: Task<Void, Never>?

    nonisolated deinit {}

    init(
        service: NearbyDiscoveryServiceProviding = NearbyDiscoveryService.shared,
        store: UnifiedMapDensityStore,
        calm: Duration = UnifiedMapDensityLoader.calm
    ) {
        self.service = service
        self.store = store
        self.calm = calm
        let known = store.latest
        self.grid = known
        self.state = (known?.cells.isEmpty ?? true) ? .idle : .cachedStale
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

    /// Redemande le cadre courant, sans attendre le calme : « Réessayer », et le retour du réseau.
    func reload(isOffline: Bool) async {
        guard let frame else { return }
        let generation = adopt(frame)
        guard !isOffline else {
            state = .offline
            return
        }
        await fetch(frame, generation: generation)
    }

    // MARK: - Interne

    private func adopt(_ frame: UnifiedMapFrame) -> Int {
        pending?.cancel()
        pending = nil
        generation += 1
        self.frame = frame
        if let known = store.grid(for: frame.cacheKey) {
            grid = known
            state = .cachedStale
        }
        return generation
    }

    private func fetch(_ frame: UnifiedMapFrame, generation: Int) async {
        guard generation == self.generation else { return }
        if cells.isEmpty { state = .loading }
        do {
            let served = try await service.density(
                latitude: frame.center.latitude,
                longitude: frame.center.longitude,
                radiusKm: frame.radiusKm,
                cellSize: frame.cellSize
            )
            guard generation == self.generation else { return }
            let painted = UnifiedMapDensityGrid(cells: served.map(\.unified), cellSize: frame.cellSize)
            store.keep(painted, for: frame.cacheKey)
            grid = painted
            state = .loaded
        } catch {
            guard generation == self.generation else { return }
            state = .error(UnifiedMapLayer.publications.rawValue)
        }
    }
}
