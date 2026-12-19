import Foundation

/// Le budget d'ajouts sans accord (#19812) : au-delà, la passerelle rend 429
/// `COMMUNITY_ADDITION_BUDGET_EXCEEDED` (+ `Retry-After`) et n'écrit RIEN.
///
/// Ce refus se DIT à l'auteur (« réessayez plus tard ») : le transport ne le
/// rejoue pas (`APIRetryPolicy.neverReplayed429Codes`) et le lève avec son code
/// (`MeeshyError.rejected`). Un 429 sans ce code — le plafond global par IP —
/// reste une panne ordinaire. Le refus ne dit pas QUI est saturé, l'acteur ou
/// la personne ajoutée (#20664).
///
/// Un geste qui fait entrer PLUS de personnes que le plafond ne passera jamais
/// (#20704) : la passerelle le refuse par un 409
/// `COMMUNITY_ADDITION_TOO_MANY_ENTRANTS` qui porte le plafond (`limit`), sans
/// `Retry-After`. Le transport le garde sur toute adresse avec son plafond, et
/// l'écran le dit sans proposer de réessayer (#22208).
public enum CommunityAdditionBudget {
    public static let refusalCode = "COMMUNITY_ADDITION_BUDGET_EXCEEDED"
    public static let tooManyCode = "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS"

    /// Les deux refus du budget, lus au même endroit par chaque geste qui fait
    /// entrer des personnes (miroir de `communityAdditionRefusalOf` web).
    public enum Refusal: Equatable, Sendable {
        /// Aucune attente ne le lèvera : le plafond SERVI se dit.
        case tooMany(limit: Int)
        /// Le budget de l'heure est épuisé : réessayer plus tard passera.
        case throttled
    }

    /// `nil` pour toute autre panne, et pour un 409 sans plafond lisible : on
    /// n'invente aucun nombre.
    public static func refusal(of error: Error) -> Refusal? {
        guard case MeeshyError.rejected(let rejection) = error else { return nil }
        if rejection.statusCode == 409, rejection.code == tooManyCode, let limit = rejection.limit, limit > 0 {
            return .tooMany(limit: limit)
        }
        return isThrottled(error) ? .throttled : nil
    }

    public static func isThrottled(_ error: Error) -> Bool {
        guard case MeeshyError.rejected(let rejection) = error else { return false }
        return rejection.statusCode == 429 && rejection.code == refusalCode
    }
}
