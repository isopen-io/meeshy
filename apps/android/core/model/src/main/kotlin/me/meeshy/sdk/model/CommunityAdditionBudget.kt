package me.meeshy.sdk.model

/**
 * Les deux refus du budget d'ajouts d'une communauté (#19812, #20704, #22208 ; miroir de `CommunityAdditionBudget` iOS
 * et de `communityAdditionRefusalOf` web), lus au même endroit par chaque geste qui fait entrer des personnes :
 *
 * - 429 `COMMUNITY_ADDITION_BUDGET_EXCEEDED` (+ `Retry-After`) : le budget de l'heure est épuisé, réessayer plus tard
 *   passera. Il ne dit pas QUI est saturé, l'acteur ou la personne ajoutée (#20664).
 * - 409 `COMMUNITY_ADDITION_TOO_MANY_ENTRANTS` + `limit` : le geste fait entrer plus de personnes que le plafond.
 *   Aucune attente ne le lèvera : le texte dit le plafond servi et ne propose pas de réessayer.
 *
 * La passerelle n'écrit RIEN dans les deux cas. Un 409 sans plafond lisible n'invente aucun nombre (`null` : l'appelant
 * garde sa lecture ordinaire), et un 429 sans ce code reste une panne ordinaire.
 */
object CommunityAdditionBudget {
    const val REFUSAL_CODE: String = "COMMUNITY_ADDITION_BUDGET_EXCEEDED"
    const val CEILING_CODE: String = "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS"

    sealed interface Refusal {
        data class TooMany(val limit: Int) : Refusal
        data object Throttled : Refusal
    }

    fun isThrottled(httpStatus: Int?, code: String?): Boolean = httpStatus == 429 && code == REFUSAL_CODE

    fun refusalOf(httpStatus: Int?, code: String?, limit: Int?): Refusal? = when {
        httpStatus == 409 && code == CEILING_CODE && limit != null -> Refusal.TooMany(limit)
        isThrottled(httpStatus, code) -> Refusal.Throttled
        else -> null
    }
}
