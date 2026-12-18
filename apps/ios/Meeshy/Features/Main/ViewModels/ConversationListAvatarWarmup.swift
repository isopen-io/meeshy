import CoreGraphics
import MeeshySDK
import MeeshyUI

/// **Les avatars des premières lignes se décodent hors du fil principal, avant que la liste se peigne** (#24180).
///
/// Mesuré sur iPhone 18 Pro Max en Release : au démarrage à froid, chaque ligne visible décodait son
/// avatar sur le fil principal, dans l'image gelée de 150 ms qui pose la liste. Décodés avant
/// `setConversations`, ils sont en mémoire quand les lignes se montent.
enum ConversationListAvatarWarmup {

    /// Plus que les lignes d'un grand écran : celles du bas du premier écran comptent aussi.
    nonisolated static let rowCount = 16

    /// L'avatar que la ligne affiche : celui du pair d'un direct, celui de la conversation sinon.
    nonisolated static func avatarURL(of conversation: Conversation) -> String? {
        conversation.type == .direct ? conversation.participantAvatarURL : conversation.avatar
    }

    nonisolated static func avatarURLs(of conversations: [Conversation], limit: Int = rowCount) -> [String] {
        conversations.prefix(limit).compactMap(avatarURL(of:)).filter { !$0.isEmpty }
    }

    static func decode(_ conversations: [Conversation]) async {
        await AvatarImageWarmup.decode(urlStrings: avatarURLs(of: conversations), size: LentilleMetrics.Avatar.size)
    }
}
