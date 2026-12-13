import Foundation
import MeeshySDK

/// **Ce qu'un transfert ENVOIE pour un message** — le même corps en ligne et dans la file durable.
///
/// - Un message ordinaire part comme une copie de sa source (`forwardedFromId`) : la passerelle en recopie les
///   pièces, et le sticker hérité voyage à côté (#10630). Une PIÈCE seule part sans le texte de son message (V2).
/// - **Un sticker PAR SA RÉFÉRENCE (#23147) se transfère par elle** : un message `sticker` n'a aucune pièce à
///   recopier, et la passerelle ignore une référence de pack posée sur un transfert — elle y refuse même celle
///   d'un emoji (`stickerReferenceTravelsWithPieces`). Le transfert part donc comme un NOUVEL envoi de la même
///   référence, sans `forwardedFromId` ni pièce ; la passerelle la prouve à nouveau (un sticker de bibliothèque
///   reçu se cite par la loi de lecture) et compose le texte.
/// - Sur la copie d'une source, le sticker hérité part SANS sa référence : c'est elle que la passerelle refuse.
///
/// La destination chiffrée est refusée AVANT, par `EndToEndDestinationGuard` : rien de ceci n'y part.
nonisolated struct ForwardCopy: Equatable {
    let content: String?
    let forwardedFromId: String?
    let forwardedFromConversationId: String?
    let sticker: MessageSticker?

    init(message: Message, sourceConversationId: String?, pieces: [String]?) {
        if let reference = Self.reference(of: message, pieces: pieces) {
            content = nil
            forwardedFromId = nil
            forwardedFromConversationId = nil
            sticker = .byReference(reference)
            return
        }
        content = pieces != nil || message.content.isEmpty ? nil : message.content
        forwardedFromId = message.id
        forwardedFromConversationId = (sourceConversationId?.isEmpty == false) ? sourceConversationId : nil
        sticker = message.sticker?.ifWireWorthy?.withoutReference.ifWireWorthy
    }

    /// La référence d'un message `sticker` qui n'est QUE sa référence : aucune pièce jointe, aucune pièce choisie.
    static func reference(of message: Message, pieces: [String]?) -> StickerReference? {
        guard pieces == nil, message.attachments.isEmpty, let sticker = message.sticker,
              sticker.templateId?.isEmpty ?? true, sticker.stickerId == nil else { return nil }
        return sticker.ref
    }
}
