import SwiftUI
import MeeshySDK

// MARK: - « Envoyer un fichier » depuis la fiche d'un autre (#21910)
//
// La fiche ne présente AUCUN sélecteur elle-même : un sélecteur de documents empilé sur une feuille qui se ferme est
// ce qui plantait. Elle se ferme, puis demande à l'app d'ouvrir notre conversation directe AVEC son sélecteur de
// fichiers — l'app le présente depuis la conversation montée, par son `fileImporter` habituel.

/// La demande que la fiche remet à l'app : la personne, et l'intention « fichier ».
public nonisolated enum ProfileSendFileRequest {
    /// L'objet de la notification est l'identifiant de la personne, comme pour `sendMessageToUser`.
    public static let notificationName = Notification.Name("sendFileToUser")

    /// Le temps que la fiche finisse de se fermer avant que l'app ne navigue.
    public static let dismissDelay: Duration = .milliseconds(300)

    /// L'identifiant de la personne lu dans une notification ; `nil` s'il manque ou est vide.
    public static func userId(from notification: Notification) -> String? {
        guard let userId = notification.object as? String, !userId.isEmpty else { return nil }
        return userId
    }
}

/// L'action « Envoyer un fichier » de la face Actions (K32), à côté d'Appeler et Vidéo. Hors ligne, elle dit ce qui
/// arrivera, comme « Écrire » : une directe connue la reçoit au retour du réseau, une première conversation l'attend.
struct ProfileSendFileAction: View {
    let reach: ProfileTalkReach
    let tint: Color
    let action: () -> Void

    var body: some View {
        MeeshyLabeledAction(
            title: Self.title,
            systemImage: Self.systemImage,
            value: ProfileStatesCopy.reachMention(reach),
            valueKind: reach == .queued ? .accent : .quiet,
            tint: tint,
            action: action
        )
        .disabled(reach == .needsNetwork)
        .accessibilityIdentifier("profile.actions.sendFile")
    }

    static var title: String {
        String(localized: "profile.relation.action.sendFile", defaultValue: "Envoyer un fichier", bundle: .module)
    }

    static let systemImage = "doc"
}

extension UserProfileSheet {
    /// Offerte sur la fiche d'un autre qu'aucun de nous n'a bloqué, comme écrire.
    var offersSendFile: Bool {
        !isCurrentUser && !isInteractionDisabled && resolvedUserId?.isEmpty == false
    }

    /// La fiche se ferme d'abord ; la demande part une fois la feuille partie, pour que l'app présente le sélecteur
    /// depuis la conversation, jamais par-dessus une feuille en train de se fermer.
    func sendFile() {
        guard offersSendFile, let userId = resolvedUserId else { return }
        dismiss()
        Task { @MainActor in
            guard await cancellableSleep(for: ProfileSendFileRequest.dismissDelay) else { return }
            NotificationCenter.default.post(name: ProfileSendFileRequest.notificationName, object: userId)
        }
    }
}
