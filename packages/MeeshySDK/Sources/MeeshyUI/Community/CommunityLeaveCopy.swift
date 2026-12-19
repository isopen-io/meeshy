import Foundation
import MeeshySDK

/// L'issue d'un départ demandé depuis le détail (#22354, #18290 N1). Seul
/// `left` ferme l'écran : un départ qui n'est pas passé le dit sous le bouton
/// « Quitter », et le lecteur reste membre sous ses yeux. Un 404 vaut `left` :
/// la passerelle dit que la communauté ou l'adhésion n'existent plus, l'état
/// voulu est atteint.
public nonisolated enum CommunityLeaveOutcome: Equatable, Sendable {
    case left
    case ignored
    case offline
    case failed
}

/// Une adhésion qui n'est pas passée sans refus nommé (#18290 N4) : le
/// refus de cooldown ou de lien en pause a ses propres mots
/// (`CommunityJoinRefusal`), le reste se dit sous « Rejoindre ».
public nonisolated enum CommunityJoinFailure: Equatable, Sendable {
    case offline
    case failed

    @MainActor var text: String {
        switch self {
        case .offline: return CommunityLeaveCopy.failureText(.offline) ?? ""
        case .failed: return CommunityLeaveCopy.failureText(.failed) ?? ""
        }
    }
}

/// Ce que la confirmation « Quitter la communauté » annonce (#18139). Miroir de
/// `leavingCommunityKeepsItsConversations` (`@meeshy/shared/utils/community-salons`) : le départ
/// (`POST /communities/:id/leave`) ne fait sortir des conversations que d'une communauté qui les garde,
/// privée ou désactivée. Quitter une communauté publique vivante garde ses conversations.
public enum CommunityLeaveCopy {
    public static func keepsConversations(isPrivate: Bool, isActive: Bool) -> Bool {
        !isPrivate && isActive
    }

    public static func keepsConversations(of community: MeeshyCommunity) -> Bool {
        keepsConversations(isPrivate: community.isPrivate, isActive: community.isActive)
    }

    static var keepsConversationsMessage: String {
        String(localized: "community.leave.confirm.keepsConversations",
               defaultValue: "Vous ne serez plus membre de cette communauté. Les conversations que vous avez rejointes restent dans votre liste.",
               bundle: .module)
    }

    static func detailMessage(keepsConversations: Bool) -> String {
        guard !keepsConversations else { return keepsConversationsMessage }
        return String(localized: "community.detail.leave.confirm.message", defaultValue: "Vous n'aurez plus accès aux conversations de cette communauté.", bundle: .module)
    }

    static func failureText(_ outcome: CommunityLeaveOutcome) -> String? {
        switch outcome {
        case .left, .ignored:
            return nil
        case .offline:
            return String(localized: "community.members.gesture.offline", defaultValue: "Hors ligne.", bundle: .module)
        case .failed:
            return String(localized: "community.members.gesture.failed", defaultValue: "Échec. Réessayez.", bundle: .module)
        }
    }

    static func settingsMessage(keepsConversations: Bool) -> String {
        guard !keepsConversations else { return keepsConversationsMessage }
        return String(localized: "community.settings.leave.confirm.message", defaultValue: "Vous n'aurez plus accès aux conversations de cette communauté.", bundle: .module)
    }
}
