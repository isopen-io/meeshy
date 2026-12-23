import Foundation
import MeeshySDK
import MeeshyUI

/// L'annonce du téléphone d'un proche (#21977, #25336) : une ligne passagère de la SyncPill, plus un toast. Un ÉVÉNEMENT, pas un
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

/// Le câblage de production : la pastille de synchronisation (#25336), famille « Mes proches », et le profil de la
/// personne au toucher.
@MainActor
final class LivePhoneReachabilityAnnouncer: PhoneReachabilityAnnouncing {

    static let shared = LivePhoneReachabilityAnnouncer()

    private let pill: SyncPillAnnouncing

    nonisolated deinit {}

    init(pill: SyncPillAnnouncing = SyncPillAnnouncements.shared) {
        self.pill = pill
    }

    func announce(_ toast: PhoneReachabilityToast) {
        let announcement = Self.announcement(for: toast)
        guard let userId = toast.userId else { return pill.post(announcement, open: nil) }
        pill.post(announcement) { DeepLinkRouter.shared.pendingDeepLink = .userProfile(username: userId) }
    }

    nonisolated static func announcement(for toast: PhoneReachabilityToast) -> SyncPillAnnouncement {
        let reachable = toast.kind == .reachable
        return SyncPillAnnouncement(
            id: "phoneReachability.\(toast.userId ?? UUID().uuidString)",
            category: .closeOnes,
            label: toast.message,
            iconName: reachable ? "iphone" : "iphone.slash",
            dotStyle: reachable ? .success : .brand
        )
    }
}
