import MeeshySDK
import SwiftUI

/// « Traduction prête » se touche : le contenu s'ouvre dans cette langue ; un échec s'ouvre sur sa feuille (#26314).
struct TranslatedContentNavigation: ViewModifier {
    let router: Router
    let openConversation: (_ conversationId: String, _ messageId: String?) -> Void

    func body(content: Content) -> some View {
        content.onReceive(NotificationCenter.default.publisher(for: .meeshyOpenTranslatedContent)) { notification in
            switch notification.object as? TranslationRequestLedger.Place {
            case .message(let conversationId, let messageId):
                router.pendingHighlightMessageId = messageId
                router.pendingHighlightConversationId = conversationId
                openConversation(conversationId, messageId)
            case .post(let postId, let commentId):
                router.push(.postDetail(postId, nil, showComments: commentId != nil, commentId: commentId))
            case nil:
                return
            }
        }
    }
}
