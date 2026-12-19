import Combine
import Foundation
import MeeshySDK

/// Ma fiche gardée par le cache suit mon compte (#24912) : nom, pseudo, bio, photo, bannière, accent, ville, voix. Toutes
/// les entrées qui me désignent sont repeintes — celle de mon identifiant ET celle de mon pseudo, quand ma fiche a été
/// ouverte par un lien — si bien que la rouvrir ne montre jamais l'ancienne bio avant le réseau.
enum OwnProfileCacheFollower {
    private static var accountWatch: AnyCancellable?

    static func followAccounts() {
        accountWatch = watch(AuthManager.shared.$currentUser.eraseToAnyPublisher()) { me in
            await CacheCoordinator.shared.profiles.repaintEverywhere { $0.carryingOwnEdits(from: me) }
        }
    }

    /// Un repeint par changement de ce que ma fiche montre, l'un après l'autre (le dernier écrit gagne) ; rien pour une
    /// session sans compte.
    static func watch(_ accounts: AnyPublisher<MeeshyUser?, Never>,
                      repaint: @escaping @Sendable (MeeshyUser) async -> Void) -> AnyCancellable {
        let queue = RepaintQueue()
        return accounts
            .compactMap { $0 }
            .removeDuplicates { shownEdits($0) == shownEdits($1) }
            .receive(on: DispatchQueue.main)
            .sink { me in MainActor.assumeIsolated { queue.enqueue { await repaint(me) } } }
    }

    @MainActor
    private final class RepaintQueue {
        nonisolated deinit {}

        private var last: Task<Void, Never>?

        func enqueue(_ work: @escaping @Sendable () async -> Void) {
            let previous = last
            last = Task {
                await previous?.value
                await work()
            }
        }
    }

    private static func shownEdits(_ user: MeeshyUser) -> [String?] {
        [user.id, user.username, user.firstName, user.lastName, user.displayName, user.bio, user.avatar, user.banner,
         user.city, user.profileAccentColor, user.timezone, user.voicePublic.map(String.init)]
    }
}
