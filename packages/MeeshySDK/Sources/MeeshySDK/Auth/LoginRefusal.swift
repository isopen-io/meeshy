import Foundation

/// Un refus de connexion qui AIDE la personne légitime (décision porteur
/// #25369 : garder l'aide).
///
/// - `.locked` : le compte est verrouillé après trop d'essais (423
///   `USER_LOCKED`, #4138) ; `until` est la fin du verrou quand la passerelle
///   la sert, `nil` sinon (passerelle antérieure) (#25978).
/// - `.passwordNotSet` : le compte n'a pas de mot de passe (401
///   `PASSWORD_NOT_SET`, #6424) ; son entrée est le lien de connexion par
///   e-mail, et le mot de passe saisi n'est pas « faux » (#25979).
///
/// Tout autre échec n'est pas un `LoginRefusal` : il reste un `.failed` dont
/// `AuthManager.errorMessage` porte la phrase.
public enum LoginRefusal: Equatable, Sendable {
    case locked(until: Date?)
    case passwordNotSet

    static let lockedCode = "USER_LOCKED"
    static let passwordNotSetCode = "PASSWORD_NOT_SET"

    public init?(error: Error) {
        switch error as? MeeshyError {
        case .rejected(let rejection) where rejection.code == Self.passwordNotSetCode:
            self = .passwordNotSet
        case .rejected(let rejection) where rejection.code == Self.lockedCode || rejection.statusCode == 423:
            self = .locked(until: rejection.lockedUntil)
        case .server(423, _):
            self = .locked(until: nil)
        default:
            return nil
        }
    }
}
