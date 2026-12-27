import Foundation
import MeeshySDK

/// L'état des relectures silencieuses du tray de stories (#26655).
struct StoryTrayDelta {
    /// Fin du dernier delta abouti et entier.
    var settledAt: Date?
    var isRunning = false
    /// La socket est revenue pendant un delta parti avant elle : un autre doit suivre.
    var owesCatchUp = false

    /// Un delta abouti vaut pour toute une fenêtre de fraîcheur du cache.
    func isSettled(at now: Date) -> Bool {
        guard let settledAt else { return false }
        return now.timeIntervalSince(settledAt) < (CachePolicy.stories.staleTTL ?? 0)
    }
}

/// Un delta ne réarme pas la fraîcheur du cache — seule la lecture complète fait sortir une story révoquée —, donc un
/// cache passé à `.stale` le reste : sans cette mémoire, chaque écran qui se monte relançait le même delta.
extension StoryViewModel {

    /// Un cache périmé vient d'être servi : au plus un delta par fenêtre de fraîcheur, et un seul à la fois.
    func revalidateTray() {
        guard !trayDelta.isRunning, !trayDelta.isSettled(at: Date()) else { return }
        readTrayDelta()
    }

    /// La socket revient d'une coupure, qui a pu taire des stories : la relecture part toujours, après celle en cours.
    func catchUpTray() {
        guard !trayDelta.isRunning else {
            trayDelta.owesCatchUp = true
            return
        }
        readTrayDelta()
    }

    /// Une lecture complète à la fois : un second appelant attend la première au lieu de la refaire.
    func readFullTray() async {
        if let fullTrayRead { return await fullTrayRead.value }
        isLoading = true
        let read = Task { await self.fetchStoriesFromNetwork() }
        fullTrayRead = read
        await read.value
        fullTrayRead = nil
        isLoading = false
    }

    private func readTrayDelta() {
        let since = Self.deltaSince(for: storyGroups)
        trayDelta.isRunning = true
        Task { [weak self] in
            await self?.fetchStoriesFromNetwork(deltaSince: since)
            self?.trayDeltaEnded()
        }
    }

    private func trayDeltaEnded() {
        trayDelta.isRunning = false
        guard trayDelta.owesCatchUp else { return }
        trayDelta.owesCatchUp = false
        readTrayDelta()
    }
}
