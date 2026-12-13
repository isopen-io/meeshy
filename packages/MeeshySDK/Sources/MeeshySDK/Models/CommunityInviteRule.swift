import Foundation

/// Qui peut inviter dans une communauté (#22349) : la règle de
/// `POST /communities/:id/invite`. Tout membre d'une communauté ouverte ; dans
/// une communauté privée, ses administrateurs et ses modérateurs seulement
/// (le créateur porte une ligne d'administrateur) ; jamais un non-membre.
/// Un bouton « Inviter » ne s'offre qu'à qui la passerelle l'accepte.
/// Miroir de `CommunityAccess.canInvite` (Android) et de `canInviteOf` (web).
public enum CommunityInviteRule {
    public static func mayInvite(role: MemberRole?, isPrivate: Bool) -> Bool {
        guard let role else { return false }
        return !isPrivate || role.hasMinimumRole(.moderator)
    }
}
