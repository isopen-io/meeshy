package me.meeshy.sdk.model.friend

/**
 * POURQUOI `POST /invitations/email` A ÉCHOUÉ, en une valeur que l'écran traduit en une phrase. Le contrat de la
 * passerelle (`services/gateway/src/routes/invitations.ts`, `middleware/rate-limit.ts`) répond
 * `{ success: false, error, code }` ; le `code` machine décide, jamais le texte de `error`.
 */
enum class EmailInvitationRefusal {
    /** 400 `VALIDATION_ERROR` : l'adresse n'est pas une adresse. */
    INVALID_ADDRESS,

    /** 409 `USER_ALREADY_EXISTS` : la personne a déjà un compte, on l'ajoute depuis Amis. */
    ALREADY_MEMBER,

    /** 409 `INVITATION_OPTED_OUT` : l'adresse s'est désinscrite des invitations. */
    OPTED_OUT,

    /** 429 `RATE_LIMIT_EXCEEDED` : dix invitations par heure et par compte. */
    RATE_LIMITED,

    /** 503 `EMAIL_SERVICE_UNAVAILABLE` : le service d'envoi est en panne. */
    SERVICE_UNAVAILABLE,

    /** 403 `EMAIL_NOT_VERIFIED` qui a traversé le gardien de validation (feuille fermée, ou aucun gardien posé). */
    EMAIL_NOT_VERIFIED,

    /** Aucune réponse : le transport a échoué (`NETWORK`, sans statut HTTP). */
    OFFLINE,

    /** Toute autre cause : le message générique. */
    OTHER,
    ;

    companion object {
        /** Le code de transport d'un appel sans réponse (`ioApiError`, :core:network). */
        const val NETWORK_CODE: String = "NETWORK"

        /** Le refus d'un appel : le `code` machine d'abord, puis le seul statut sans ambiguïté (429). */
        fun of(httpStatus: Int?, code: String?): EmailInvitationRefusal = when (code) {
            "VALIDATION_ERROR" -> INVALID_ADDRESS
            "USER_ALREADY_EXISTS" -> ALREADY_MEMBER
            "INVITATION_OPTED_OUT" -> OPTED_OUT
            "RATE_LIMIT_EXCEEDED" -> RATE_LIMITED
            "EMAIL_SERVICE_UNAVAILABLE" -> SERVICE_UNAVAILABLE
            "EMAIL_NOT_VERIFIED" -> EMAIL_NOT_VERIFIED
            NETWORK_CODE -> if (httpStatus == null) OFFLINE else OTHER
            else -> if (httpStatus == HTTP_TOO_MANY_REQUESTS) RATE_LIMITED else OTHER
        }

        private const val HTTP_TOO_MANY_REQUESTS = 429
    }
}
