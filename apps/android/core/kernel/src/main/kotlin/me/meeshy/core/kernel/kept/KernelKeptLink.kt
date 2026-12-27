package me.meeshy.core.kernel.kept

import java.time.Instant
import java.time.format.DateTimeParseException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.ReferenceAccess

/**
 * Un signet (#26059) : le lien d'une publication ou d'une communauté et sa date de garde. Rien du contenu n'est copié ; il se
 * lit en direct, sous les droits du lecteur. Miroir de `KernelKeptPostLink` et `KernelKeptCommunityLink`.
 */
public data class KernelKeptLink(
    val target: Target,
    /** ISO 8601 UTC, à la milliseconde. */
    val keptAt: String,
) {
    public sealed interface Target {
        public val id: String

        /** Désigne la même publication ou la même communauté, quel que soit le genre servi. */
        public fun isSameAs(other: Target): Boolean = when (this) {
            is Post -> other is Post && other.id == id
            is Community -> other is Community && other.id == id
        }
    }

    /** [type] : le genre servi (`POST`, `REEL`, `STORY`, `STATUS`…), gardé brut. */
    public data class Post(override val id: String, val type: String) : Target {
        override fun toString(): String = "Post"
    }

    public data class Community(override val id: String) : Target {
        override fun toString(): String = "Community"
    }

    override fun toString(): String = "KernelKeptLink"

    internal val kind: String
        get() = when (target) {
            is Post -> KernelKept.KIND_POST
            is Community -> KernelKept.KIND_COMMUNITY
        }

    internal fun toJson(): JsonObject {
        val ref = when (target) {
            is Post -> mapOf("postId" to JsonPrimitive(target.id), "type" to JsonPrimitive(target.type))
            is Community -> mapOf("communityId" to JsonPrimitive(target.id))
        }
        return JsonObject(mapOf("keptAt" to JsonPrimitive(keptAt), "ref" to JsonObject(ref)))
    }
}

/**
 * Ce que dit la carte d'un signet. Une panne ne se lit jamais comme une suppression, et aucune réponse ne retire un signet.
 * « Indisponible » n'est pas une preuve d'absence : une passerelle d'avant #26161 répond de même quand elle n'a pas reconnu la session du
 * lecteur ; la carte offre donc toujours « Réessayer ».
 */
public enum class KernelKeptCard {
    /** Le contenu servi se montre. */
    SHOWN,

    /** Échue, mais le lecteur y est nommé : ni contenu ni média sur la carte ; « Ouvrir » mène à l'écran habituel, qui compte la vue. */
    OPENS_ELSEWHERE,
    DELETED,
    UNAVAILABLE,

    /** « Impossible de charger », avec « Réessayer ». */
    UNREACHABLE,
    SIGNED_OUT,
    ;

    public val offersRetry: Boolean get() = this == UNAVAILABLE || this == UNREACHABLE

    public companion object {
        /** La publication est servie. À relire à chaque affichage : l'échéance passe pendant que la carte est à l'écran. */
        public fun served(expiresAt: String?, isMine: Boolean, referenceAccess: ReferenceAccess?, nowEpochMs: Long): KernelKeptCard {
            if (isMine || expiresAt == null) return SHOWN
            val expiry = try {
                Instant.parse(expiresAt).toEpochMilli()
            } catch (_: DateTimeParseException) {
                return UNREACHABLE
            }
            return when {
                expiry > nowEpochMs -> SHOWN
                referenceAccess == ReferenceAccess.GRANTED -> OPENS_ELSEWHERE
                else -> UNAVAILABLE
            }
        }

        /**
         * La lecture a échoué. [status] : `null` sans réponse du serveur. [reason] : la passerelle dit quand elle n'a pas
         * reconnu la session (#26161) ; une plus ancienne se tait, et « Réessayer » reste offert.
         */
        public fun refused(status: Int?, code: String?, reason: String?): KernelKeptCard = when (status) {
            401 -> SIGNED_OUT
            404 -> when {
                reason == "SESSION_NOT_RECOGNIZED" -> SIGNED_OUT
                code == "POST_DELETED" -> DELETED
                else -> UNAVAILABLE
            }
            403 -> UNAVAILABLE
            else -> UNREACHABLE
        }
    }
}
