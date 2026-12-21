import CoreGraphics
import MeeshySDK

/// **L'aiguillage de l'appui long** (#25117, #25301) : tenir une bulle, une
/// tuile ou une bulle de la Rivière ouvre le menu Meeshy du message, sa liste
/// verticale et son rail d'emojis. Jamais une réponse, quel que soit
/// l'interrupteur des Réglages. Le double toucher et les actions VoiceOver qui
/// nomment le menu arrivent par le même chemin.
struct MessageLongPressDispatcher {
    let presentMenu: (Message, CGRect?, String?, RiverOverlayFace?) -> Void

    func handle(_ message: Message, cellFrame: CGRect?, pieceId: String?, riverFace: RiverOverlayFace?) {
        presentMenu(message, cellFrame, pieceId, riverFace)
    }
}
