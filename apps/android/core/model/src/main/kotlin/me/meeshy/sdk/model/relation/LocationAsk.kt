package me.meeshy.sdk.model.relation

import kotlinx.serialization.Serializable

/**
 * Ce qu'est devenue une demande « Tu es où ? » (#23175, #23317), iso `LocationAskOutcome` (iOS) : le code nommé par la
 * passerelle d'abord, son statut ensuite (429 déjà demandé, 403 sous Ami, 404/503 indisponible), le transport coupé dit
 * « hors ligne ».
 */
public enum class LocationAskOutcome {
    ASKED,
    TOO_SOON,
    FORBIDDEN,
    RATE_LIMITED,
    UNAVAILABLE,
    OFFLINE,
    FAILED,
    ;

    /** Ce que la rangée dit de cette issue, à côté du bouton. */
    public val notice: LocationAskNotice
        get() = when (this) {
            ASKED -> LocationAskNotice.SENT
            TOO_SOON -> LocationAskNotice.TOO_SOON
            FORBIDDEN -> LocationAskNotice.FORBIDDEN
            UNAVAILABLE -> LocationAskNotice.UNAVAILABLE
            OFFLINE -> LocationAskNotice.OFFLINE
            RATE_LIMITED, FAILED -> LocationAskNotice.FAILED
        }

    public companion object {
        public fun ofRefusal(code: String?, httpStatus: Int?): LocationAskOutcome = when (code) {
            TOO_SOON_CODE -> TOO_SOON
            FORBIDDEN_CODE -> FORBIDDEN
            RATE_LIMITED_CODE -> RATE_LIMITED
            UNAVAILABLE_CODE -> UNAVAILABLE
            NETWORK_CODE -> OFFLINE
            else -> when (httpStatus) {
                TOO_MANY_REQUESTS -> TOO_SOON
                FORBIDDEN_STATUS -> FORBIDDEN
                NOT_FOUND, SERVICE_UNAVAILABLE -> UNAVAILABLE
                else -> FAILED
            }
        }

        private const val TOO_SOON_CODE = "SHARED_LOCATION_REQUEST_TOO_SOON"
        private const val FORBIDDEN_CODE = "SHARED_LOCATION_REQUEST_FORBIDDEN"
        private const val RATE_LIMITED_CODE = "SHARED_LOCATION_RATE_LIMITED"
        private const val UNAVAILABLE_CODE = "SHARED_LOCATION_UNAVAILABLE"
        private const val NETWORK_CODE = "NETWORK"
        private const val FORBIDDEN_STATUS = 403
        private const val NOT_FOUND = 404
        private const val TOO_MANY_REQUESTS = 429
        private const val SERVICE_UNAVAILABLE = 503
    }
}

/** Ce que la rangée dit d'une demande, une phrase par sens (`location.ask.*` du catalogue iOS). */
public enum class LocationAskNotice { SENT, TOO_SOON, FORBIDDEN, UNAVAILABLE, OFFLINE, FAILED }

/**
 * L'état du geste « Tu es où ? » d'une fiche : mise à jour OPTIMISTE — « Demande envoyée » se dit dès le geste ([begin]),
 * la passerelle confirme ou la remplace par le refus nommé ([settle]). Immuable.
 */
public data class LocationAskStatus(
    val isSending: Boolean = false,
    val notice: LocationAskNotice? = null,
) {
    public fun begin(): LocationAskStatus = LocationAskStatus(isSending = true, notice = LocationAskNotice.SENT)

    public fun settle(outcome: LocationAskOutcome): LocationAskStatus = LocationAskStatus(isSending = false, notice = outcome.notice)

    /** La phrase s'efface ; le geste reste offert. */
    public fun dismissed(): LocationAskStatus = copy(notice = null)
}

/** « Tu es où ? » se PROPOSE dès Ami (`location.temporary`), iso `FriendPreviewActions.offered(.whereAreYou)`. */
public object LocationAskOfferRule {
    public fun offers(level: RelationLevel): Boolean = level >= RelationFeature.LOCATION_TEMPORARY.minimumLevel
}

/** Les gestes de la rangée de position d'une fiche (#23317). */
public enum class ProfileLocationGesture { SHARE, STOP, ASK }

/**
 * LA LOI D'AFFICHAGE de la rangée de position d'une fiche (#23317, iso #23315) : dès Ami, « Partager ma position » (ou
 * « Arrêter » pendant un partage) puis « Tu es où ? », côte à côte ; sous Ami, seul un partage en cours reste arrêtable, et
 * « Tu es où ? » est ABSENT. Un niveau inconnu (`null`) n'ouvre rien.
 */
public object ProfileLocationGestures {
    public fun of(level: RelationLevel?, isSharing: Boolean): List<ProfileLocationGesture> =
        of(offered = level != null && LocationAskOfferRule.offers(level), isSharing = isSharing)

    public fun of(offered: Boolean, isSharing: Boolean): List<ProfileLocationGesture> {
        val primary = when {
            isSharing -> ProfileLocationGesture.STOP
            offered -> ProfileLocationGesture.SHARE
            else -> null
        }
        return listOfNotNull(primary, ProfileLocationGesture.ASK.takeIf { offered })
    }
}

/**
 * Le corps de `POST /relations/:userId/location/ask` : `{ own? }`. [own] est nul tant qu'Android ne joint pas sa position
 * (#23305) ; `explicitNulls = false` l'omet, et la passerelle rejette un `own: null`.
 */
@Serializable
public data class LocationAskBody(val own: LocationAskPositionWire? = null)

/** Une position exacte et datée (`locationAskPositionSchema`, strict). */
@Serializable
public data class LocationAskPositionWire(
    val latitude: Double,
    val longitude: Double,
    val accuracy: Double? = null,
    val measuredAt: String,
)

/** L'accusé de la demande : `{ askId, askedAt }`. */
@Serializable
public data class LocationAskAck(val askId: String? = null, val askedAt: String? = null)
