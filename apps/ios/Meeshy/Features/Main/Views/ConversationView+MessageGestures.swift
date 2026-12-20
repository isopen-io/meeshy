import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les gestes des messages (#25116, #25117)

extension ConversationView {

    /// L'appui long d'une bulle, d'une tuile ou d'une bulle de la Rivière.
    var longPressDispatcher: MessageLongPressDispatcher {
        MessageLongPressDispatcher(
            betaEnabled: { MessageGestureBetaFlag.isOn },
            offer: { MessageLongPressRoute.Offer.of($0, authority: menuAuthority) },
            presentMenu: { presentLongPressMenu(for: $0, cellFrame: $1, pieceId: $2, riverFace: $3) },
            reply: { message, piece in if let piece { triggerReply(for: message, citing: piece) } else { triggerReply(for: message) } },
            openReactionBar: { armQuickReactionBar(for: $0, anchor: $1, pieceId: $2) }
        )
    }

    /// La barre d'emojis au-dessus de la bulle tenue, dans la même transaction
    /// que la citation et la demande de clavier (règle 1 de la planche).
    private func armQuickReactionBar(for message: Message, anchor: CGRect?, pieceId: String?) {
        let arming = QuickReactionArming(pieceId: pieceId, keyboardHeightAtCapture: keyboardHeight, composerHeightAtCapture: composerHeight)
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            overlayState.quickReactionAnchorFrame = anchor
            overlayState.quickReactionMessageId = message.id
            overlayState.quickReactionArming = arming
        }
    }
}
