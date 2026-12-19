import Foundation
import MeeshySDK

/// Le disque des positions qu'on me partage (#24912) : le magasin CHIFFRÉ du `CacheCoordinator`, clé = le compte qui les
/// a reçues. Il n'écrit que pour le compte encore connecté — une écriture partie juste avant la déconnexion ne recrée
/// rien après la purge — et une liste vide efface la ligne au lieu de la garder.
struct SharedLocationsDiskKeeper: SharedLocationsKeeping {
    let userId: String

    func kept() async -> [SharedLocationKept] {
        switch await CacheCoordinator.shared.sharedLocations.load(for: userId) {
        case .fresh(let kept, _), .stale(let kept, _):
            return kept
        case .expired, .empty:
            return []
        }
    }

    func keep(_ entries: [SharedLocationKept]) async {
        let account = await MainActor.run { AuthManager.shared.currentUser?.id }
        guard !userId.isEmpty, account == userId else { return }
        guard !entries.isEmpty else {
            await CacheCoordinator.shared.sharedLocations.invalidate(for: userId)
            return
        }
        await bestEffort("sharedLocations.keep", category: .cache) {
            try await CacheCoordinator.shared.sharedLocations.save(entries, for: userId)
        }
    }
}
