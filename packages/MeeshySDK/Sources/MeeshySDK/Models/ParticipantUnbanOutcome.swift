import Foundation

/// Pourquoi une levée de bannissement n'a PAS rendu l'appartenance (#23621,
/// #23654, #23697). Lever un bannissement le lève toujours ; rendre
/// l'appartenance est une seconde décision, que la passerelle peut retenir
/// (conversation close, règle de la paire, communauté, budget des ajouts,
/// relecture en panne). Les codes vivent dans
/// `packages/shared/types/membership-withheld.ts` ; `message` est la phrase
/// anglaise servie pour un client qui ne connaît pas encore un code.
public struct MembershipWithheld: Decodable, Sendable, Equatable {
    public let code: String
    public let message: String
    /// Le tête-à-tête que la paire a ouvert depuis : c'est celui-là qu'on ouvre.
    public let existingConversationId: String?
    /// Pour `COMMUNITY_ADDITION_BUDGET_EXCEEDED` : dans combien de secondes réessayer.
    public let retryAfter: Int?

    public init(code: String, message: String, existingConversationId: String? = nil, retryAfter: Int? = nil) {
        self.code = code
        self.message = message
        self.existingConversationId = existingConversationId
        self.retryAfter = retryAfter
    }
}

/// La réponse de `PATCH /conversations/:id/participants/:userId/unban`.
///
/// `membershipRestored` est `nil` contre une passerelle antérieure à #23621 :
/// on n'en déduit rien, et rien n'est annoncé au modérateur de plus que la
/// levée elle-même (rétrocompatibilité, #9223).
public struct ParticipantUnbanOutcome: Decodable, Sendable, Equatable {
    public let membershipRestored: Bool?
    public let membershipWithheld: MembershipWithheld?

    public init(membershipRestored: Bool? = nil, membershipWithheld: MembershipWithheld? = nil) {
        self.membershipRestored = membershipRestored
        self.membershipWithheld = membershipWithheld
    }

    private enum CodingKeys: String, CodingKey { case membershipRestored, membershipWithheld }

    /// Une cause illisible (champ requis absent, type inattendu) n'empêche pas
    /// la levée d'avoir réussi : elle se lit comme « aucune cause servie ».
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        membershipRestored = try? container.decodeIfPresent(Bool.self, forKey: .membershipRestored)
        membershipWithheld = try? container.decodeIfPresent(MembershipWithheld.self, forKey: .membershipWithheld)
    }

    /// La cause à dire au modérateur, ou `nil` : l'appartenance a été rendue,
    /// ou la passerelle n'a rien dit.
    public var withheldCause: MembershipWithheld? {
        membershipRestored == true ? nil : membershipWithheld
    }
}
