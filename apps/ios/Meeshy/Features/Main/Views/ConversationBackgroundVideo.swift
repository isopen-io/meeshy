import Foundation
import MeeshySDK

// MARK: - La vidéo d'un fond (#26356) : quand elle tourne, et son fichier

nonisolated enum ConversationBackgroundVideoLaw {
    /// La vidéo tourne ; sinon elle reste sur une image fixe. `badCellular` dit aussi l'économie de données.
    static func plays(decorationAllowed: Bool, reduceMotion: Bool, network: NetworkCondition) -> Bool {
        decorationAllowed && !reduceMotion && network != .badCellular
    }
}

/// Le fichier d'une vidéo de fond, dans le cache média de l'appareil : téléchargé une fois, puis lu sans réseau.
nonisolated enum ConversationBackgroundFilm {
    static func onDevice(_ addresses: [String?]) -> URL? {
        addresses.compactMap { $0 }.compactMap(resolved).compactMap(kept).first
    }

    /// Un fichier que le serveur a interdit de garder ne se redemande pas : il serait perdu à l'arrivée.
    static func download(_ address: String) async -> URL? {
        guard let remote = resolved(address) else { return nil }
        guard await !CacheCoordinator.shared.video.refusesStorage(of: remote.absoluteString) else { return nil }
        return await CacheCoordinator.videoLocalFileURLAwait(for: remote)
    }

    private static func resolved(_ address: String) -> URL? {
        address.isEmpty ? nil : MeeshyConfig.resolveMediaURL(address)
    }

    private static func kept(_ url: URL) -> URL? {
        guard url.isFileURL else { return CacheCoordinator.videoLocalFileURL(for: url.absoluteString) }
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }
}
