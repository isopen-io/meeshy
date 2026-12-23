import Foundation
import MeeshySDK

@MainActor
protocol FeedbackToastSurfacing: AnyObject {
    func showSuccess(_ message: String)
    func showError(_ message: String)
    /// Erreur actionnable — le tap exécute `tapAction` (typiquement l'ouverture
    /// des Réglages après un refus de permission).
    func showError(_ message: String, tapAction: @escaping () -> Void)
}

extension FeedbackToastManager: FeedbackToastSurfacing {}

/// **L'issue d'un message ou d'une demande envoyés à quelqu'un** (#25932) : message rapide, « Tu es où ? », « Tu vas
/// bien ? », « Tu as la charge ? », invitation, contenu. Toujours dans la pilule qui sort de la Dynamic Island, partie
/// comme refusée — jamais sous le composant qui l'a envoyée.
@MainActor
enum GestureOutcomePill {
    static func show(_ text: String, succeeded: Bool, toasts: FeedbackToastSurfacing = FeedbackToastManager.shared) {
        if succeeded { toasts.showSuccess(text) } else { toasts.showError(text) }
    }

    static func show(_ outcome: BatteryAskOutcome, toasts: FeedbackToastSurfacing = FeedbackToastManager.shared) {
        let refusal = BatteryAskWording.notice(for: outcome)
        show(refusal ?? BatteryAskWording.requested, succeeded: refusal == nil, toasts: toasts)
    }
}
