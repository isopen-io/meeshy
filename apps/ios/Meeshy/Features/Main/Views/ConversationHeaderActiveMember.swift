import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - Active Member (for conversation detail header)

/// L'un des trois participants les plus actifs, en avatar dans l'en-tête.
///
/// La pile est une MISE EN AVANT de ces personnes (#7831): chacune porte donc l'identité avec laquelle sa fiche
/// s'ouvre — construite par `ProfileSheetUser.from(message:)`, exactement
/// comme l'avatar d'une bulle, pour qu'un visiteur sans compte mène à sa fiche
/// de participation et jamais à un compte qui n'existe pas.
struct ConversationActiveMember: Identifiable {
    let id: String
    let name: String
    let color: String
    let avatarURL: String?
    let profile: ProfileSheetUser
    /// Clé de « est dans la conversation » (#8892) : `id` est l'identifiant de
    /// PARTICIPATION, le serveur annonce un inscrit par son COMPTE.
    let viewingKey: String
    /// Son contour équipé, la référence servie avec son message (#10946).
    var ring: ServedProfileDecorItem? = nil

    /// Son compte, pour le menu de la personne (#24911) ; `nil` : un visiteur sans compte.
    var personId: String? {
        guard let userId = profile.userId, !userId.isEmpty, !profile.isAnonymous else { return nil }
        return userId
    }

    static func ranked(from messages: [Message], fallbackColor: String, limit: Int = 3) -> [ConversationActiveMember] {
        let tally = messages
            .filter { !$0.isMe && !$0.senderId.isEmpty }
            .reduce(into: [String: (first: Message, count: Int)]()) { tally, message in
                let current = tally[message.senderId]
                tally[message.senderId] = (current?.first ?? message, (current?.count ?? 0) + 1)
            }
        return tally
            .sorted { $0.value.count > $1.value.count }
            .prefix(limit)
            .map { senderId, entry in
                ConversationActiveMember(
                    id: senderId,
                    name: entry.first.senderName ?? "?",
                    color: entry.first.senderColor ?? fallbackColor,
                    avatarURL: entry.first.senderAvatarURL,
                    profile: .from(message: entry.first),
                    viewingKey: entry.first.viewingKey,
                    ring: entry.first.senderRing
                )
            }
    }
}

// MARK: - Tap

/// Ce qu'ouvre le toucher d'un avatar de la pile : la story tant qu'elle n'a
/// pas été vue, sinon le profil de la personne.
enum ConversationHeaderMemberTap: Equatable {
    case story
    case profile

    static func resolve(storyState: StoryRingState) -> ConversationHeaderMemberTap {
        storyState == .unread ? .story : .profile
    }
}

// MARK: - Long press

/// Les entrées de l'appui long, dans l'ordre où elles se lisent.
enum ConversationHeaderMemberMenuEntry: Equatable {
    case viewStory
    case viewProfile
    case conversationDetails
    case sendMessage

    /// Un membre qui a un compte reçoit le menu de la personne (#24911) — ses stories, sa photo, sa fiche, écrire — de
    /// son avatar même : il ne reste ici que ce qui tient à la conversation.
    static func entries(storyState: StoryRingState, knowsPerson: Bool = false) -> [ConversationHeaderMemberMenuEntry] {
        guard !knowsPerson else { return [.conversationDetails] }
        let story: [ConversationHeaderMemberMenuEntry] = storyState == .none ? [] : [.viewStory]
        return story + [.viewProfile, .conversationDetails, .sendMessage]
    }
}
