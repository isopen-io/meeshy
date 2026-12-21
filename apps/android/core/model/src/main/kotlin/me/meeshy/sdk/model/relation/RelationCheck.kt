package me.meeshy.sdk.model.relation

import kotlinx.serialization.Serializable

/**
 * « TU VAS BIEN ? » et « DISPO POUR UN APPEL ? » (#25268, #25270) — la lecture Kotlin de
 * `packages/shared/types/relation-check.ts`, iso `RelationCheck.swift` (MeeshySDK, #25269).
 *
 * Le demandeur est NOMMÉ ; le sollicité répond d'un geste, depuis le bouton de sa notification ou depuis l'app. Ignorer ou
 * laisser expirer n'envoie rien. La passerelle tient la loi de la paire, le délai de 10 minutes et le scellement : ce
 * module ne rejuge rien, il dit ce qu'Android PROPOSE et lit ce qu'elle a répondu.
 */
public object RelationCheckContract {
    /** `RELATION_CHECK_WINDOW_MINUTES` : une demande par paire et par type toutes les 10 minutes. */
    public const val WINDOW_MINUTES: Int = 10

    /** `RELATION_CHECK_TTL_SECONDS` : une demande vit une heure, puis répondre rend `RELATION_CHECK_GONE`. */
    public const val TTL_SECONDS: Int = 60 * 60

    public const val INVALID: String = "RELATION_CHECK_INVALID"
    public const val FORBIDDEN: String = "RELATION_CHECK_FORBIDDEN"
    public const val TOO_SOON: String = "RELATION_CHECK_TOO_SOON"
    public const val GONE: String = "RELATION_CHECK_GONE"

    private val ASK_ID = Regex("^[0-9a-fA-F]{32}$")

    /** L'identifiant d'une demande (`relationCheckAskIdSchema`) : 32 caractères hexadécimaux. */
    public fun isAskId(value: String?): Boolean = value != null && ASK_ID.matches(value)
}

/** `RELATION_CHECK_KINDS`, avec la feature de cercle qui OUVRE la demande (la loi de paire de la passerelle). */
public enum class RelationCheckKind(
    public val wire: String,
    public val askNotificationType: String,
    public val answeredNotificationType: String,
    /** « Tu vas bien ? » suit le Bring ; « Dispo pour un appel ? » suit la dispo d'appel. */
    public val feature: RelationFeature,
) {
    WELLBEING("wellbeing", "wellbeing_ask", "wellbeing_answered", RelationFeature.BRING),
    CALL("call", "call_ask", "call_ask_answered", RelationFeature.PRESENCE_CALL_AVAILABILITY),
    ;

    /** `RELATION_CHECK_ANSWERS` : les réponses que ce type admet, dans l'ordre des boutons. */
    public val answers: List<RelationCheckAnswer>
        get() = when (this) {
            WELLBEING -> listOf(RelationCheckAnswer.FINE)
            CALL -> listOf(RelationCheckAnswer.AVAILABLE, RelationCheckAnswer.NOT_NOW)
        }

    public companion object {
        /** Le type que porte une notification de SOLLICITATION ; `null` pour tout autre type. */
        public fun asked(notificationType: String?): RelationCheckKind? = entries.firstOrNull { it.askNotificationType == notificationType }
    }
}

/** La réponse : `fine` ne répond qu'à `wellbeing` ; `available` et `not-now` qu'à `call`. */
public enum class RelationCheckAnswer(public val wire: String) {
    FINE("fine"),
    AVAILABLE("available"),
    NOT_NOW("not-now"),
    ;

    public companion object {
        public fun of(wire: String?): RelationCheckAnswer? = entries.firstOrNull { it.wire == wire }
    }
}

/** Le corps de `POST /relations/:userId/check/ask` (`relationCheckAskBodySchema`, strict). */
@Serializable
public data class RelationCheckAskBody(val kind: String) {
    public companion object {
        public fun of(kind: RelationCheckKind): RelationCheckAskBody = RelationCheckAskBody(kind.wire)
    }
}

/** Le corps de `POST /relations/checks/:askId/answer` (`relationCheckAnswerBodySchema`, strict). */
@Serializable
public data class RelationCheckAnswerBody(val answer: String) {
    public companion object {
        public fun of(answer: RelationCheckAnswer): RelationCheckAnswerBody = RelationCheckAnswerBody(answer.wire)
    }
}

/** L'accusé de la demande (`RelationCheckAskAck`). La passerelle rend le même quand le sollicité a coupé ces demandes. */
@Serializable
public data class RelationCheckAskAck(val askId: String? = null, val kind: String? = null, val askedAt: String? = null)

/** L'accusé de la réponse (`RelationCheckAnswerAck`). */
@Serializable
public data class RelationCheckAnswerAck(val kind: String? = null, val answer: String? = null, val answeredAt: String? = null)

/**
 * Ce qu'est devenue une demande, iso `RelationCheckAskOutcome` (iOS) : le code nommé par la passerelle d'abord, son statut
 * ensuite (429 déjà demandé, 403 refusé, 404/503 indisponible), le transport coupé dit « hors ligne ».
 */
public enum class RelationCheckAskOutcome {
    ASKED,
    TOO_SOON,
    FORBIDDEN,
    UNAVAILABLE,
    OFFLINE,
    FAILED,
    ;

    /** « Déjà demandé » n'est pas un échec : la personne a bien une demande en cours. */
    public val isSent: Boolean get() = this == ASKED || this == TOO_SOON

    public companion object {
        public fun ofRefusal(code: String?, httpStatus: Int?): RelationCheckAskOutcome = when (code) {
            RelationCheckContract.TOO_SOON -> TOO_SOON
            RelationCheckContract.FORBIDDEN -> FORBIDDEN
            NETWORK_CODE -> OFFLINE
            else -> when (httpStatus) {
                TOO_MANY_REQUESTS -> TOO_SOON
                FORBIDDEN_STATUS -> FORBIDDEN
                NOT_FOUND, SERVICE_UNAVAILABLE -> UNAVAILABLE
                else -> FAILED
            }
        }
    }
}

/** Ce qu'est devenue une réponse, iso `RelationCheckAnswerOutcome` (iOS). */
public enum class RelationCheckAnswerOutcome {
    ANSWERED,

    /** Expirée, déjà répondue, ou pas la mienne : rien à rejouer. */
    GONE,

    /** La réponse n'appartient pas au type de la demande. */
    INVALID,
    OFFLINE,
    FAILED,
    ;

    /** La bannière se retire quand il n'y a plus rien à répondre ; sans réseau ou sur un échec, elle reste pour un second geste. */
    public val retiresBanner: Boolean get() = this == ANSWERED || this == GONE

    public companion object {
        public fun ofRefusal(code: String?, httpStatus: Int?): RelationCheckAnswerOutcome = when (code) {
            RelationCheckContract.GONE -> GONE
            RelationCheckContract.INVALID -> INVALID
            NETWORK_CODE -> OFFLINE
            else -> when (httpStatus) {
                NOT_FOUND, GONE_STATUS -> GONE
                BAD_REQUEST -> INVALID
                else -> FAILED
            }
        }
    }
}

private const val NETWORK_CODE = "NETWORK"
private const val BAD_REQUEST = 400
private const val FORBIDDEN_STATUS = 403
private const val NOT_FOUND = 404
private const val GONE_STATUS = 410
private const val TOO_MANY_REQUESTS = 429
private const val SERVICE_UNAVAILABLE = 503

/**
 * LA LOI D'OFFRE DU ⋯ DE LA PLAQUE (#25270), iso `UnifiedMapPersonCardModel.overflow` (iOS, #25269) : « Tu vas bien ? »
 * s'offre quand le cercle ouvre le Bring, « Dispo pour un appel ? » quand il ouvre la dispo d'appel ; jamais hors ligne,
 * jamais sous un cercle non servi. Ce qui est fermé est ABSENT, sans cadenas.
 */
public object RelationCheckOffer {
    public fun offered(circle: SharedLocationCircle?, isOffline: Boolean): List<RelationCheckKind> {
        if (isOffline || circle == null) return emptyList()
        return RelationCheckKind.entries.filter { circle.level >= it.feature.minimumLevel }
    }
}

/** Un bouton de la bannière d'une demande reçue. */
public sealed interface RelationCheckBannerAction {
    /** Répondre sans ouvrir l'app. */
    public data class Answer(val answer: RelationCheckAnswer) : RelationCheckBannerAction

    /** Appeler le demandeur : l'app s'ouvre, l'appel part, et « Oui, dispo » lui est répondu. */
    public data object CallBack : RelationCheckBannerAction
}

/**
 * Les boutons de la bannière (#25270), iso `RelationCheckNotificationCategory` (iOS, #25269) : « Je vais bien » ; « Oui,
 * dispo » · « Appeler » · « Pas maintenant ». Balayer n'envoie rien.
 */
public object RelationCheckBannerActions {
    public fun of(kind: RelationCheckKind): List<RelationCheckBannerAction> = when (kind) {
        RelationCheckKind.WELLBEING -> listOf(RelationCheckBannerAction.Answer(RelationCheckAnswer.FINE))
        RelationCheckKind.CALL -> listOf(
            RelationCheckBannerAction.Answer(RelationCheckAnswer.AVAILABLE),
            RelationCheckBannerAction.CallBack,
            RelationCheckBannerAction.Answer(RelationCheckAnswer.NOT_NOW),
        )
    }
}

/**
 * Une demande reçue, lue dans `data` du push : la demande ([askId], cible des boutons), son type, et le demandeur — `userId`
 * des métadonnées (`senderId` en repli), que « Appeler » appelle. `null` hors d'une sollicitation valide.
 */
public data class RelationCheckPush(
    val kind: RelationCheckKind,
    val askId: String,
    val askerId: String?,
    val askerName: String?,
) {
    public companion object {
        public fun from(data: Map<String, String>): RelationCheckPush? {
            fun text(key: String): String? = data[key]?.trim()?.takeIf { it.isNotEmpty() }
            val kind = RelationCheckKind.asked(text("type")) ?: return null
            val askId = text("askId")?.takeIf(RelationCheckContract::isAskId) ?: return null
            return RelationCheckPush(
                kind = kind,
                askId = askId,
                askerId = text("userId") ?: text("senderId"),
                askerName = text("senderDisplayName") ?: text("senderUsername"),
            )
        }
    }
}
