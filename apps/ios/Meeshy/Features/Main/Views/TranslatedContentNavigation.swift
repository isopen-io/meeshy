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
            guard let place = notification.object as? TranslationRequestLedger.Place else { return }
            Self.open(place, with: router, openConversation: openConversation)
        }
    }

    /// Ce qui est présenté part d'abord : poussé dessous, le contenu ne se verrait pas.
    static func open(_ place: TranslationRequestLedger.Place, with router: Router,
                     openConversation: (_ conversationId: String, _ messageId: String?) -> Void) {
        switch place {
        case .message(let conversationId, let messageId):
            router.pendingHighlightMessageId = messageId
            router.pendingHighlightConversationId = conversationId
            openConversation(conversationId, messageId)
        case .post(let postId, let commentId):
            let route = Route.postDetail(postId, nil, showComments: commentId != nil, commentId: commentId)
            // En feuille, le routeur libère lui-même l'écran et remplace sur place un post déjà ouvert (#24213). Dans le
            // panneau de l'iPad, rien ne le fait : la feuille du Kernel resterait devant, ouverte (#26059).
            guard !router.presentsPostDetailAsSheet else { return router.push(route) }
            router.clearPresentedSurfaces { _ in router.push(route) }
        case .story(let storyId, let commentId):
            router.clearPresentedSurfaces { _ in
                router.push(.storyNotificationTarget(
                    storyId: storyId, intent: commentId == nil ? .view : .comments, context: Self.ownRequest,
                    commentId: commentId, parentCommentId: nil
                ))
            }
        case .mood(let statusId):
            router.openContentFlow(.moods(postId: statusId))
        }
    }
}
