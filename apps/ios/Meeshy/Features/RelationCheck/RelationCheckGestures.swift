import Foundation
import MeeshySDK
import MeeshyUI

/// Ce que l'écran dit d'une demande « Tu vas bien ? » / « Dispo pour un appel ? ». « Déjà demandé » n'est pas un
/// échec : la personne a bien une demande en cours.
nonisolated struct RelationCheckNote: Equatable, Sendable {
    let text: String
    let isSent: Bool

    init(_ outcome: RelationCheckAskOutcome) {
        switch outcome {
        case .asked:
            text = RelationCheckWording.requested
            isSent = true
        case .tooSoon:
            text = RelationCheckWording.tooSoon
            isSent = true
        case .forbidden:
            text = RelationCheckWording.forbidden
            isSent = false
        case .unavailable:
            text = RelationCheckWording.unavailable
            isSent = false
        case .offline:
            text = RelationCheckWording.offline
            isSent = false
        case .failed:
            text = RelationCheckWording.failed
            isSent = false
        }
    }
}

/// Les gestes du menu ⋯ de la plaque (#25269) : la demande part, un toast dit son issue.
enum RelationCheckGestures {
    static func ask(_ userId: String, kind: RelationCheckKind,
                    service: RelationCheckServiceProviding = RelationCheckService.shared) async {
        let note = RelationCheckNote(await service.ask(userId: userId, kind: kind))
        if note.isSent {
            HapticFeedback.light()
            FeedbackToastManager.shared.showSuccess(note.text)
        } else {
            FeedbackToastManager.shared.showError(note.text)
        }
    }
}
