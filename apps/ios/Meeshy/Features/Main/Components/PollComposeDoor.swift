import Foundation
import MeeshySDK

/// Où la tuile « Sondage » du (+) existe (#12640), comme sur le web
/// (`poll-compose-source.ts`, `composer-attachment-panel.tsx`).
///
/// Jamais en conversation chiffrée de bout en bout : la passerelle y refuse le
/// sondage (`POLL_E2EE_UNSUPPORTED`), mais APRÈS avoir reçu la question en
/// clair — la porte se ferme donc avant le geste. Jamais pour un invité dont
/// le lien restreint ce qu'il joint. Testée dans `PollComposeDoorTests`.
nonisolated enum PollComposeDoor {
    static func isOffered(allowance: GuestAttachmentAllowance, endToEndRefusal: EndToEndSendRefusal?) -> Bool {
        endToEndRefusal == nil && !allowance.isRestricted
    }
}
