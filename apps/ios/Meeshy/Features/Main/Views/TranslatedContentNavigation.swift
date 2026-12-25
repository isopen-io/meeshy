import MeeshySDK
import SwiftUI

/// « Traduction prête » se touche : le contenu s'ouvre dans cette langue ; un échec s'ouvre sur sa feuille (#26314).
struct TranslatedContentNavigation: ViewModifier {
    let router: Router
    let openConversation: (_ conversationId: String, _ messageId: String?) -> Void

    /// La demande vient de la personne elle-même : l'écran d'une story expirée n'a aucun acteur à nommer.
    private static var ownRequest: StoryNotificationContext {
        StoryNotificationContext(actorAvatar: nil, actorDisplayName: "", trigger: .comment(preview: ""), occurredAt: Date())
    }

    func body(content: Content) -> some View {
        content.onReceive(NotificationCenter.default.publisher(for: .meeshyOpenTranslatedContent)) { notification in
            switch notification.object as? TranslationRequestLedger.Place {
            case .message(let conversationId, let messageId):
                router.pendingHighlightMessageId = messageId
                router.pendingHighlightConversationId = conversationId
                openConversation(conversationId, messageId)
            case .post(let postId, let commentId):
                router.push(.postDetail(postId, nil, showComments: commentId != nil, commentId: commentId))
            case .story(let storyId, let commentId):
                // Ce qui est présenté part d'abord : poussée dessous, la story ne se verrait pas.
                router.clearPresentedSurfaces { _ in
                    router.push(.storyNotificationTarget(
                        storyId: storyId, intent: commentId == nil ? .view : .comments, context: Self.ownRequest,
                        commentId: commentId, parentCommentId: nil
                    ))
                }
            case nil:
                return
            }
        }
    }
}
