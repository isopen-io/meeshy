import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Renommer » dans « Sa fiche » (#21418) : la rangée ouvre l'alerte de renommage sur le nom personnel que je donne à
/// cette personne. Le titre de la fiche change tout de suite ; un refus du serveur le ramène et le dit.
struct ProfileRenameRow: View {
    let userId: String
    let profileName: String
    let tint: Color
    var names: ContactNameBook = .shared

    @State private var target: ContactRenameTarget?
    @State private var text = ""

    var body: some View {
        MeeshyToggleRow(ContactRenameCopy.action, systemImage: "pencil", showsDivider: true, tint: tint) {
            text = ContactDisplayName.draft(contactName: names.contactName(for: userId))
            target = ContactRenameTarget(userId: userId, profileName: profileName)
        }
        .accessibilityIdentifier("profile.actions.rename")
        .modifier(ContactRenameAlert(target: $target, text: $text) { person, name in
            Task {
                guard await !names.rename(userId: person.userId, to: name) else { return }
                FeedbackToastManager.shared.showError(ContactRenameCopy.failure)
            }
        })
    }
}
