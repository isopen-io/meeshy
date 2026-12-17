import Foundation

/// La porte que la connexion prend, décidée par ce qui est SAISI (#23997).
///
/// L'inscription crée par défaut des comptes sans mot de passe : l'écran de
/// connexion ne peut donc pas exiger les deux champs. Un seul écran, un seul
/// bouton « Continuer », et cette loi tranche :
///
/// | mot de passe | identifiant | porte |
/// |---|---|---|
/// | non vide | quelconque | `.password` — la connexion par mot de passe |
/// | vide | adresse e-mail valide | `.emailCode` — un code et un lien partent |
/// | vide | pseudo, numéro, ou rien | `.needsPasswordOrEmail` — refus sous le champ |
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

    public static func resolve(identifier: String, password: String) -> LoginDoor {
        guard password.isEmpty else { return .password }
        return SignupForm.isEmailValid(identifier) ? .emailCode : .needsPasswordOrEmail
    }

    /// « Continuer » est actif dès que l'identifiant porte autre chose que des
    /// espaces — le mot de passe n'entre pas dans cette décision.
    public static func canContinue(identifier: String) -> Bool {
        !identifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// L'adresse telle qu'elle part vers la passerelle : sans espaces autour,
    /// en minuscules — comme l'inscription l'aurait envoyée.
    public static func normalizedEmail(_ identifier: String) -> String {
        identifier.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}
