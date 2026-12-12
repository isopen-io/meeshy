import Foundation
import MeeshySDK

/// **Le refus DÉFINITIF d'un sticker par sa référence** (#23147).
///
/// La passerelle prouve la référence avant toute écriture (`admitSendSticker`) et refuse ce qu'elle ne prouve
/// pas, sous un CODE : version ou item de pack inconnu, sticker de bibliothèque indisponible, référence
/// malformée, type `sticker` sans référence, référence posée à côté d'une pièce. Le même corps serait refusé
/// encore, par le socket comme par la file durable : l'envoi est retiré, comme les autres envois optimistes
/// qu'un refus ferme. Le refus du CLAIR dans une conversation chiffrée (`E2EE_PLAINTEXT_REFUSED`) a sa propre
/// voie, lue avant celle-ci.
///
/// **Seul un refus qui porte l'un de ces codes est définitif.** La passerelle rend aussi un 400 SANS code pour
/// toute erreur de `handleMessage` (base indisponible, conversation introuvable, citation invalide) : une erreur
/// passagère ne doit pas retirer la bulle ni perdre le sticker. Tant que la route ne sert pas le code de manière
/// typée, ce refus se rejoue (repli socket, puis file) — c'est voulu.
nonisolated enum StickerReferenceRefusal {
    /// `STICKER_REF_REFUSALS` (`services/stickers/stickerRefAdmission.ts`), `STICKER_TYPE_WITHOUT_REFERENCE`
    /// (`services/messaging/messageStickerRefSend.ts`) et `STICKER_REF_WITH_PIECES` (`MessageValidator.ts`).
    static let codes: Set<String> = [
        "STICKER_REF_MALFORMED",
        "STICKER_PACK_ITEM_UNKNOWN",
        "STICKER_USER_UNAVAILABLE",
        "STICKER_TYPE_WITHOUT_REFERENCE",
        "STICKER_REF_WITH_PIECES",
    ]

    static func isDefinitive(_ error: any Error, for outgoing: OutgoingMessage) -> Bool {
        guard outgoing.sticker?.referenceMessageType != nil,
              case MeeshyError.rejected(let rejection) = error, let code = rejection.code else { return false }
        return codes.contains(code)
    }

    /// Ce que l'auteur lit quand sa bulle est retirée, dans la langue de l'app.
    static var userMessage: String {
        String(localized: "conversation.send.stickerReferenceRefused",
               defaultValue: "Ce sticker n’est plus disponible : il n’est pas parti.", bundle: .main)
    }
}
