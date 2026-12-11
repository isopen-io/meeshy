import Foundation
import MeeshySDK

/// **Le refus DÉFINITIF d'un sticker par sa référence** (#23147).
///
/// La passerelle prouve la référence avant toute écriture (`admitSendSticker`) et refuse en 400 ce qu'elle ne
/// prouve pas : version ou item de pack inconnu, sticker de bibliothèque indisponible, référence malformée ou
/// posée à côté d'une pièce. Le même corps serait refusé encore, par le socket comme par la file durable :
/// l'envoi est retiré, comme les autres envois optimistes qu'un refus ferme. Le refus du CLAIR dans une
/// conversation chiffrée (`E2EE_PLAINTEXT_REFUSED`) a sa propre voie, lue avant celle-ci.
///
/// Le corps d'un refus de `POST /conversations/:id/messages` ne voyage pas typé (`rejectionPolicy` opaque) :
/// seul le statut se lit, et il ne compte que pour un envoi qui porte une référence que la passerelle prouve.
nonisolated enum StickerReferenceRefusal {
    static func isDefinitive(_ error: any Error, for outgoing: OutgoingMessage) -> Bool {
        guard outgoing.sticker?.referenceMessageType != nil else { return false }
        switch error {
        case MeeshyError.server(let statusCode, _): return statusCode == 400
        case MeeshyError.rejected(let rejection): return rejection.statusCode == 400
        default: return false
        }
    }

    /// Ce que l'auteur lit quand sa bulle est retirée, dans la langue de l'app.
    static var userMessage: String {
        String(localized: "conversation.send.stickerReferenceRefused",
               defaultValue: "Ce sticker n’est plus disponible : il n’est pas parti.", bundle: .main)
    }
}
