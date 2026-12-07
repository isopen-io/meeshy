import Foundation
import MeeshySDK

extension FeedPendingEngagement {
    /// Les j'aime et favoris encore en file dans l'outbox du compte actif —
    /// ce qu'une relecture servie ne doit pas défaire (#22630).
    static func live() async -> FeedPendingEngagement {
        await load(from: DependencyContainer.shared.feedPersistence)
    }
}
