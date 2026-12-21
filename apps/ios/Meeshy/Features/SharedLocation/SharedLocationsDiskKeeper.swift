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
        await write(entries, to: CacheCoordinator.shared.sharedLocations, label: "sharedLocations.keep")
    }

    /// Les derniers points des partages terminés (#24976) : leur magasin à part, gardé 7 jours.
    func keptLastSeen() async -> [SharedLocationKept] {
        switch await CacheCoordinator.shared.lastSharedLocations.load(for: userId) {
        case .fresh(let kept, _), .stale(let kept, _):
            return kept
        case .expired, .empty:
            return []
        }
    }

    func keepLastSeen(_ entries: [SharedLocationKept]) async {
        await write(entries, to: CacheCoordinator.shared.lastSharedLocations, label: "lastSharedLocations.keep")
    }

    private func write(_ entries: [SharedLocationKept], to store: GRDBCacheStore<String, SharedLocationKept>,
                       label: StaticString) async {
        let account = await MainActor.run { AuthManager.shared.currentUser?.id }
        guard !userId.isEmpty, account == userId else { return }
        guard !entries.isEmpty else {
            await store.invalidate(for: userId)
            return
        }
        await bestEffort(label, category: .cache) {
            try await store.save(entries, for: userId)
        }
    }
}
