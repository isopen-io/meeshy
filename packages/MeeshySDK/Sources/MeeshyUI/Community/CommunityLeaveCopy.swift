import Foundation
import MeeshySDK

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

    static func settingsMessage(keepsConversations: Bool) -> String {
        guard !keepsConversations else { return keepsConversationsMessage }
        return String(localized: "community.settings.leave.confirm.message", defaultValue: "Vous n'aurez plus accès aux conversations de cette communauté.", bundle: .module)
    }
}
