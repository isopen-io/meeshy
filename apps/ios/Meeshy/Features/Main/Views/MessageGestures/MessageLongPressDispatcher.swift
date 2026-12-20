import CoreGraphics
import MeeshySDK

/// **L'aiguillage de l'appui long** (#25117) : la route que décide
/// `MessageLongPressRoute`, exécutée par les gestes que l'hôte possède déjà —
/// le menu (`presentLongPressMenu`), la réponse (`triggerReply`) et la barre
/// de réaction rapide. Le fil, la Rivière et la tuile d'une pièce passent tous
/// par ici : un appui long ne se décide qu'à un endroit.
///
/// La bêta se lit AU GESTE (une lecture par appui long), jamais au rendu des
/// cellules : aucun coût par rangée, et la bascule de l'interrupteur vaut dès
/// l'appui suivant.
struct MessageLongPressDispatcher {
    let betaEnabled: () -> Bool
    let offer: (Message) -> MessageLongPressRoute.Offer
    let presentMenu: (Message, CGRect?, String?, RiverOverlayFace?) -> Void
    let reply: (Message, MessageAttachment?) -> Void
    let openReactionBar: (Message, CGRect?, String?) -> Void

    func handle(_ message: Message, cellFrame: CGRect?, pieceId: String?, riverFace: RiverOverlayFace?) {
        let piece = MessagePieceTarget.piece(pieceId, in: message)
        switch MessageLongPressRoute.resolve(betaEnabled: betaEnabled(), offer: offer(message), piece: piece?.id, intent: MessagePressIntent.current) {
        case .overlayMenu:
            presentMenu(message, cellFrame, pieceId, riverFace)
        case .reply(_, let withReactionBar):
            reply(message, piece)
            if withReactionBar { openReactionBar(message, cellFrame, piece?.id) }
        case .reactionBar(let target):
            openReactionBar(message, cellFrame, target)
        case .nothing:
            return
        }
    }
}
