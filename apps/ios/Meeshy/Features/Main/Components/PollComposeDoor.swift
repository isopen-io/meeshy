import Foundation
import MeeshySDK

/// Où l'onglet « Sondage » du (+) existe (#12640).
///
/// Jamais en conversation chiffrée de bout en bout : la passerelle y refuse le
/// sondage (`POLL_E2EE_UNSUPPORTED`), mais APRÈS avoir reçu la question en
/// clair — la porte se ferme donc avant le geste. Jamais pour un invité, que
/// son lien restreigne ou non ce qu'il joint (planche
/// `panneau-d-ajout-vue-finale`, loi 3, #22444). Testée dans `PollComposeDoorTests`.
nonisolated enum PollComposeDoor {
    static func isOffered(allowance: GuestAttachmentAllowance, endToEndRefusal: EndToEndSendRefusal?, isGuest: Bool) -> Bool {
        endToEndRefusal == nil && !allowance.sealsEndToEnd && !allowance.isRestricted && !isGuest
    }
}
