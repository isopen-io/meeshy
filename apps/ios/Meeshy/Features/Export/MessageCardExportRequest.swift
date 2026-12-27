import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Ce que la feuille d'export reçoit : la carte telle que le lecteur la lit,
/// les autres langues où elle existe, et qui signe le filigrane.
struct MessageCardExportRequest {
    /// La carte telle que le lecteur la lit — ses médias compris (#8692).
    let subject: MessageCardSubject
    /// Les langues dans lesquelles la réponse existe — l'original d'abord.
    let languages: [String]
    let subjectIn: (String) -> MessageCardSubject?
    /// Le pseudo de qui exporte — il signe le filigrane, anonymat ou pas.
    let handle: String?
    /// `nil` quand la conversation n'en a pas : l'option ne s'offre alors pas.
    let conversationTitle: String?
    let accentColor: String
    /// « Export rapide » : le format par défaut, enregistré dès que la carte est peinte.
    let quick: Bool
    /// Le contenu vient d'un échange chiffré de bout en bout : aucun site externe
    /// n'est interrogé pour un lien qu'il porte. Sans défaut — chaque porte répond.
    let isEndToEndEncrypted: Bool
    /// Un commentaire de post (#9686) : les compositions offertes au-dessus de l'aperçu.
    var composition: MessageCardCommentComposition? = nil
    var lead: MessageCardLead? = nil
}
