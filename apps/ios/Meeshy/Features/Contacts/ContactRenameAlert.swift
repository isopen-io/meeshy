import SwiftUI
import MeeshySDK

/// La personne qu'on renomme : son identifiant, et son nom de profil — le texte d'attente du champ.
nonisolated struct ContactRenameTarget: Identifiable, Equatable, Sendable {
    let userId: String
    let profileName: String

    var id: String { userId }
}

/// L'alerte « Renommer » (#21418), la même depuis la liste de contacts et depuis la fiche : le champ s'ouvre sur le nom
/// personnel actuel — vide quand il n'y en a pas —, le nom de profil en texte d'attente. Valider un champ vide rend à
/// la personne son nom de profil.
struct ContactRenameAlert: ViewModifier {
    @Binding var target: ContactRenameTarget?
    @Binding var text: String
    let onSubmit: (ContactRenameTarget, String) -> Void

    func body(content: Content) -> some View {
        content.alert(
            ContactRenameCopy.title,
            isPresented: Binding(
                get: { target != nil },
                set: { if !$0 { target = nil } }
            ),
            presenting: target
        ) { person in
            TextField(person.profileName, text: $text)
            Button(String(localized: "common.save", defaultValue: "Enregistrer", bundle: .main)) {
                onSubmit(person, text)
            }
            Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) {}
        } message: { _ in
            Text(ContactRenameCopy.message)
        }
    }
}

/// Les mots du renommage.
enum ContactRenameCopy {
    static var action: String {
        String(localized: "contacts.list.rename", defaultValue: "Renommer", bundle: .main)
    }

    static var title: String {
        String(localized: "contacts.list.rename.title", defaultValue: "Renommer ce contact", bundle: .main)
    }

    static var message: String {
        String(localized: "contacts.list.rename.message", defaultValue: "Ce nom n'est visible que par toi. Laisse le champ vide pour retrouver son nom de profil.", bundle: .main)
    }

    static var failure: String {
        String(localized: "contacts.list.rename.error", defaultValue: "Impossible de renommer ce contact", bundle: .main)
    }
}
