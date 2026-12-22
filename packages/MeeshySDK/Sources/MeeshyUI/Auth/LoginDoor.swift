import Foundation

/// La porte que la connexion prend, décidée par ce qui est SAISI (#23997).
///
/// L'inscription crée par défaut des comptes sans mot de passe : l'écran de
/// connexion ne peut donc pas exiger les deux champs. Un seul écran, un seul
/// bouton, qui DIT la porte qu'il ouvre (#25911), et cette loi tranche :
///
/// | mot de passe | identifiant | porte | bouton |
/// |---|---|---|---|
/// | assez long | quelconque | `.password` | « Me connecter » |
/// | vide | adresse e-mail valide | `.emailCode` | « Envoyer un lien de connexion par e-mail » |
/// | commencé | quelconque | `.needsPasswordOrEmail` | « Me connecter », inactif |
/// | vide | pseudo, numéro, ou rien | `.needsPasswordOrEmail` | « Me connecter », inactif |
///
/// Fonction PURE, sans réseau ni singleton : la même loi est écrite côté web
/// et côté Android (`:core:model`) — toute évolution touche les trois.
/// L'adresse se juge par `SignupForm.isEmailValid`, la règle de l'inscription :
/// une adresse que l'inscription accepte est une adresse que la connexion
/// reconnaît.
public enum LoginDoor: Equatable {
    case password
    case emailCode
    case needsPasswordOrEmail

    /// « Me connecter » s'allume deux caractères avant le minimum du serveur
    /// (#25911) : l'approche se voit, le serveur juge.
    public static let passwordUnlockLength = SignupForm.passwordMinLength - 2

    public static func resolve(identifier: String, password: String) -> LoginDoor {
        if acceptsPassword(password) { return .password }
        return password.isEmpty && SignupForm.isEmailValid(identifier) ? .emailCode : .needsPasswordOrEmail
    }

    /// La longueur se compte en unités UTF-16, comme le serveur, le web et
    /// Android.
    public static func acceptsPassword(_ password: String) -> Bool {
        password.utf16.count >= passwordUnlockLength
    }

    /// Le bouton est actif quand un identifiant est saisi et qu'une porte
    /// s'ouvre vraiment.
    public static func canContinue(identifier: String, password: String) -> Bool {
        !identifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && resolve(identifier: identifier, password: password) != .needsPasswordOrEmail
    }

    /// L'adresse telle qu'elle part vers la passerelle : sans espaces autour,
    /// en minuscules — comme l'inscription l'aurait envoyée.
    public static func normalizedEmail(_ identifier: String) -> String {
        identifier.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}
