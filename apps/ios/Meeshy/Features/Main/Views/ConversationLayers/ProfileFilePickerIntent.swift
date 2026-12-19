import Foundation
import MeeshySDK

// MARK: - « Envoyer un fichier » depuis une fiche de profil (#21910)
//
// La fiche se ferme et la racine arme `router.pendingFilePicker` ; la directe avec cette personne, une fois montée,
// présente son `fileImporter` habituel (`ConversationComposerPickers`). Présenter un sélecteur pendant que la feuille
// se ferme ou que la pile se remplace est ce qui plantait : il ne se lève qu'une fois les transitions finies.

/// La demande armée par la racine : la personne visée, et quand.
struct ProfileFilePickerRequest: Equatable {
    let peerId: String
    let armedAt: Date
}

/// La loi : seule la DIRECTE avec la personne visée consomme la demande, et seulement tant qu'elle est fraîche — une
/// ouverture ratée (réseau, PIN abandonné) ne fait pas surgir le sélecteur à la prochaine visite de cette directe.
enum ProfileFilePickerIntent {
    static let lifetime: TimeInterval = 15
    /// Le temps que la feuille de profil finisse de se fermer et que la conversation finisse d'entrer.
    static let settleDelay: Duration = .milliseconds(450)

    static func opens(_ request: ProfileFilePickerRequest?,
                      conversationType: MeeshyConversation.ConversationType?,
                      participantUserId: String?,
                      now: Date = Date()) -> Bool {
        guard let request, !request.peerId.isEmpty, conversationType == .direct,
              now.timeIntervalSince(request.armedAt) <= lifetime else { return false }
        return participantUserId?.lowercased() == request.peerId.lowercased()
    }
}
