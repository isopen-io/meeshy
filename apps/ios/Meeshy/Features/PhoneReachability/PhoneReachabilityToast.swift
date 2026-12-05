import Foundation
import MeeshySDK
import MeeshyUI

/// L'annonce du téléphone d'un proche (#21977) : un toast bref, et non une ligne de la SyncPill. Un ÉVÉNEMENT, pas un
/// état : il passe et ne revient qu'avec un nouvel événement. L'heure et la cause restent sur la fiche, que le toucher
/// ouvre.
nonisolated struct PhoneReachabilityToast: Equatable, Sendable {
    /// `nil` quand le push ne nomme personne : le toast se lit, il ne s'ouvre pas.
    let userId: String?
    let kind: PhoneReachabilityAnnouncementKind?
    let message: String
}

@MainActor
protocol PhoneReachabilityAnnouncing: AnyObject {
    func announce(_ toast: PhoneReachabilityToast)
}

/// Le câblage de production : le toast de l'app, et le profil de la personne au toucher.
@MainActor
final class LivePhoneReachabilityAnnouncer: PhoneReachabilityAnnouncing {

    static let shared = LivePhoneReachabilityAnnouncer()

    nonisolated deinit {}

    func announce(_ toast: PhoneReachabilityToast) {
        let type: FeedbackToastType = toast.kind == .reachable ? .success : .info
        guard let userId = toast.userId else {
            FeedbackToastManager.shared.show(toast.message, type: type)
            return
        }
        FeedbackToastManager.shared.show(toast.message, type: type) {
            DeepLinkRouter.shared.pendingDeepLink = .userProfile(username: userId)
        }
    }
}
