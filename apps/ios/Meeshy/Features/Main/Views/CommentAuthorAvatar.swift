import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'avatar de l'auteur d'un commentaire, de post comme de story (#24936) : le
/// même que partout ailleurs. Il porte la présence, l'humeur, la pastille du
/// cercle de l'auteur pour moi et l'anneau de stories ; le toucher suit la loi
/// de la personne (#24911) — sa story non vue d'abord, sinon son profil —, et
/// l'appui long ouvre son menu.
///
/// Les lectures sont celles de l'en-tête d'un post du fil : l'humeur et
/// l'anneau arrivent résolus par l'hôte, la pastille de cercle se lit dans
/// l'environnement (`avatarCircleLevels`), les portes de la personne aussi
/// (`avatarPersonDoors`), et la présence se relit sous `LivePresence`, qui seul
/// se repeint quand elle change — ni la ligne ni la liste.
struct CommentAuthorAvatar: View {
    let comment: FeedComment
    var moodEmoji: String?
    var storyState: StoryRingState = .none
    var onViewProfile: (() -> Void)?
    var onMoodTap: ((CGPoint) -> Void)?

    /// Le compte de l'auteur, pour le menu de la personne ; `nil` : aucun compte.
    nonisolated static func personId(of comment: FeedComment) -> String? {
        PersonAvatarMenu.account(comment.authorId)
    }

    var body: some View {
        LivePresence { MeeshyAvatar(
            name: comment.author,
            context: .postComment,
            accentColor: comment.authorColor,
            avatarURL: comment.authorAvatarURL,
            storyState: storyState,
            moodEmoji: moodEmoji,
            presenceState: PresenceManager.shared.knownPresenceState(for: comment.authorId),
            ring: comment.authorRing, circleUserId: comment.authorId, personId: Self.personId(of: comment),
            onViewProfile: onViewProfile,
            onMoodTap: onMoodTap
        ) }
        .accessibilityHidden(true)
    }
}
