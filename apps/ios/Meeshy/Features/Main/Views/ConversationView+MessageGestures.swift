import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les gestes des messages (#25116, #25301)

extension ConversationView {

    /// L'appui long d'une bulle, d'une tuile ou d'une bulle de la Rivière.
    var longPressDispatcher: MessageLongPressDispatcher {
        MessageLongPressDispatcher(
            presentMenu: { presentLongPressMenu(for: $0, cellFrame: $1, pieceId: $2, riverFace: $3) }
        )
    }

    /// La barre armée manque de place au-dessus de la bulle : le fil descend
    /// (#25182). Une seule demande en vol — la barre la réclame à chaque
    /// mouvement du clavier, et l'ancre ne bouge qu'au retour du fil.
    func requestThreadRoom(_ distance: CGFloat) {
        guard scrollState.contentNudge == nil, distance > 0 else { return }
        scrollState.contentNudgeCount += 1
        scrollState.contentNudge = MessageListContentNudge(token: scrollState.contentNudgeCount, distance: distance)
    }
}
