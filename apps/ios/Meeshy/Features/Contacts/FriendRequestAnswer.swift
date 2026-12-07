import SwiftUI
import MeeshyUI

// MARK: - Répondre à une demande reçue (vue Amis v3, O2, #22739)
//
// Partout où une demande reçue se lit — la vue Amis, Mes cercles, la liste des demandes —, « Accepter » et « Refuser »
// sont des boutons LIBELLÉS du kit : Accepter en primaire, Refuser en doux. Le rituel du Sang reste : une demande de
// Sang ne s'accepte pas d'ici, l'hôte garde son geste du rituel.

/// Les mots de la réponse à une demande.
enum FriendRequestAnswerCopy {
    static var accept: String {
        String(localized: "friends.answer.accept", defaultValue: "Accepter", bundle: .main)
    }

    static var decline: String {
        String(localized: "friends.answer.decline", defaultValue: "Refuser", bundle: .main)
    }

    static func acceptSpoken(name: String) -> String {
        String(format: String(localized: "contacts.requests.accept-a11y", defaultValue: "Accepter la demande de %@", bundle: .main), name)
    }

    static func declineSpoken(name: String) -> String {
        String(format: String(localized: "contacts.requests.reject-a11y", defaultValue: "Refuser la demande de %@", bundle: .main), name)
    }
}

/// « Refuser » puis « Accepter », en capsules du kit (36 de haut, cible de 44). Aux très grandes polices, elles
/// s'empilent. VoiceOver lit « Accepter la demande de … », « Refuser la demande de … ».
struct FriendRequestAnswerButtons: View {
    let name: String
    let requestId: String
    /// `nil` : la demande ne s'accepte pas d'ici (un Sang passe par le rituel).
    let onAccept: (() -> Void)?
    let onDecline: () -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.sm))
            : AnyLayout(HStackLayout(spacing: MeeshySpacing.sm))
        layout {
            MeeshyButton(FriendRequestAnswerCopy.decline, kind: .tinted, size: .s36, action: onDecline)
                .accessibilityLabel(FriendRequestAnswerCopy.declineSpoken(name: name))
                .accessibilityIdentifier("friends.request.decline.\(requestId)")
            if let onAccept {
                MeeshyButton(FriendRequestAnswerCopy.accept, kind: .primary, size: .s36, action: onAccept)
                    .accessibilityLabel(FriendRequestAnswerCopy.acceptSpoken(name: name))
                    .accessibilityIdentifier("friends.request.accept.\(requestId)")
            }
        }
    }
}
