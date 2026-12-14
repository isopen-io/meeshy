package me.meeshy.sdk.model

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull

/**
 * Une personne bannie d'une conversation, telle que la sert `GET /conversations/:id/participants/banned` (#23697) —
 * modérateur et au-dessus, le plus récent d'abord. Port de `BannedParticipant.swift` (MeeshySDK).
 *
 * `GET …/participants` ne sert que les lignes vivantes : un bannissement ferme la ligne, donc la personne bannie
 * n'apparaît que dans cette liste-ci, et c'est elle qui rend la levée joignable après coup, visiteur sans compte compris.
 */
data class BannedParticipant(
    val participantId: String,
    val userId: String? = null,
    val username: String? = null,
    val displayName: String,
    val avatar: String? = null,
    /** Rang DANS la conversation au moment du bannissement. */
    val role: MemberRole = MemberRole.MEMBER,
    val bannedAt: String? = null,
    /** La passerelle dit si le lecteur peut lever CE bannissement (rang strictement supérieur). Absent ⇒ non. */
    val canLift: Boolean,
) {
    /** La clé que `PATCH …/participants/:key/unban` accepte : la ligne de participant, seule identité d'un visiteur. */
    val liftKey: String get() = participantId
}

/** Lecture et repli de la liste des bannis : une ligne illisible tombe seule, ses voisines restent. */
object BannedParticipants {

    fun decode(element: JsonElement?): List<BannedParticipant> =
        (element as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::row) }

    fun without(rows: List<BannedParticipant>, participantId: String): List<BannedParticipant> =
        rows.filterNot { it.participantId == participantId }

    /** Une levée refusée remet la ligne à sa place — jamais en double si une relecture l'a déjà rendue. */
    fun restored(rows: List<BannedParticipant>, row: BannedParticipant, index: Int): List<BannedParticipant> {
        if (rows.any { it.participantId == row.participantId }) return rows
        val at = index.coerceIn(0, rows.size)
        return rows.take(at) + row + rows.drop(at)
    }

    private fun row(obj: JsonObject): BannedParticipant? {
        val participantId = obj.text("participantId") ?: return null
        val username = obj.text("username")
        return BannedParticipant(
            participantId = participantId,
            userId = obj.text("userId"),
            username = username,
            displayName = obj.text("displayName") ?: username ?: "",
            avatar = obj.text("avatar"),
            role = MemberRole.from(obj.text("role")),
            bannedAt = obj.text("bannedAt"),
            canLift = (obj["canLift"] as? JsonPrimitive)?.booleanOrNull == true,
        )
    }
}

/**
 * Pourquoi une levée de bannissement n'a PAS rendu l'appartenance (#23621, #23654). Les codes vivent dans
 * `packages/shared/types/membership-withheld.ts` ; [message] est la phrase servie pour un client sans table.
 */
data class MembershipWithheld(
    val code: String,
    val message: String,
    /** Le tête-à-tête que la paire a ouvert depuis : c'est celui-là qu'on ouvre. */
    val existingConversationId: String? = null,
    /** Pour `COMMUNITY_ADDITION_BUDGET_EXCEEDED` : dans combien de secondes réessayer. */
    val retryAfter: Int? = null,
)

/**
 * La réponse de `PATCH /conversations/:id/participants/:key/unban`. [membershipRestored] est `null` contre une
 * passerelle antérieure à #23621 : on n'en déduit rien (rétrocompatibilité, #9223). Port de `ParticipantUnbanOutcome.swift`.
 */
data class ParticipantUnbanOutcome(
    val membershipRestored: Boolean? = null,
    val membershipWithheld: MembershipWithheld? = null,
) {
    /** La cause à dire au modérateur, ou `null` : l'appartenance a été rendue, ou la passerelle n'a rien dit. */
    val withheldCause: MembershipWithheld? get() = if (membershipRestored == true) null else membershipWithheld

    companion object {
        fun decode(element: JsonElement?): ParticipantUnbanOutcome {
            val obj = element as? JsonObject ?: return ParticipantUnbanOutcome()
            return ParticipantUnbanOutcome(
                membershipRestored = (obj["membershipRestored"] as? JsonPrimitive)?.booleanOrNull,
                membershipWithheld = (obj["membershipWithheld"] as? JsonObject)?.let(::withheld),
            )
        }

        private fun withheld(obj: JsonObject): MembershipWithheld? {
            val code = obj.text("code") ?: return null
            val message = obj.text("message") ?: return null
            return MembershipWithheld(
                code = code,
                message = message,
                existingConversationId = obj.text("existingConversationId"),
                retryAfter = (obj["retryAfter"] as? JsonPrimitive)?.intOrNull,
            )
        }
    }
}

private fun JsonObject.text(key: String): String? =
    (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }

/**
 * La cause d'une appartenance retenue, telle que le modérateur la LIT : une phrase de la langue de l'appareil par code
 * connu, la phrase servie sinon ([Served]). Même table que `UnbanWithheldNotice.localizedMessage` (MeeshyUI).
 */
enum class UnbanWithheldReason {
    CONVERSATION_CLOSED,
    CONVERSATION_UNVERIFIABLE,
    COMMUNITY_INVITE_FORBIDDEN,
    COMMUNITY_NOT_ADDABLE,
    COMMUNITY_BUDGET,
    COMMUNITY_ADMISSION_FAILED,
    COMMUNITY_WITHDRAWN,
    COMMUNITY_UNVERIFIABLE,
    PAIR_FULL,
    PAIR_SUPERSEDED,
    SERVED;

    companion object {
        fun from(code: String): UnbanWithheldReason = when (code) {
            "CONVERSATION_CLOSED" -> CONVERSATION_CLOSED
            "CONVERSATION_STATE_UNVERIFIABLE" -> CONVERSATION_UNVERIFIABLE
            "COMMUNITY_INVITE_FORBIDDEN" -> COMMUNITY_INVITE_FORBIDDEN
            "COMMUNITY_PARTICIPANT_NOT_ADDABLE" -> COMMUNITY_NOT_ADDABLE
            "COMMUNITY_ADDITION_BUDGET_EXCEEDED" -> COMMUNITY_BUDGET
            "COMMUNITY_ADMISSION_FAILED" -> COMMUNITY_ADMISSION_FAILED
            "COMMUNITY_MEMBERSHIP_WITHDRAWN" -> COMMUNITY_WITHDRAWN
            "COMMUNITY_MEMBERSHIP_UNVERIFIABLE" -> COMMUNITY_UNVERIFIABLE
            "E2EE_DIRECT_STAYS_A_PAIR", "EXTERNAL_CONVERSATION_SINGLE_MEMBER" -> PAIR_FULL
            "E2EE_DIRECT_ALREADY_END_TO_END", "DIRECT_READABLE_RETURN_SUPERSEDED" -> PAIR_SUPERSEDED
            else -> SERVED
        }
    }
}

/** Un délai de nouvel essai arrondi VERS LE HAUT à l'unité qui se dit (secondes, minutes, heures). */
data class UnbanRetryDelay(val amount: Int, val unit: Step) {
    enum class Step(val seconds: Int) { SECOND(1), MINUTE(60), HOUR(3600) }

    companion object {
        fun of(seconds: Int?): UnbanRetryDelay? {
            if (seconds == null || seconds <= 0) return null
            val unit = when {
                seconds >= Step.HOUR.seconds -> Step.HOUR
                seconds >= Step.MINUTE.seconds -> Step.MINUTE
                else -> Step.SECOND
            }
            return UnbanRetryDelay((seconds + unit.seconds - 1) / unit.seconds, unit)
        }
    }
}

/** Ce que le modérateur lit après une levée qui n'a pas rendu l'appartenance. `null` ⇒ rien de plus que « levé ». */
data class UnbanWithheldNotice(
    val reason: UnbanWithheldReason,
    val servedMessage: String,
    val existingConversationId: String?,
    val retryDelay: UnbanRetryDelay?,
) {
    companion object {
        fun of(outcome: ParticipantUnbanOutcome): UnbanWithheldNotice? {
            val cause = outcome.withheldCause ?: return null
            return UnbanWithheldNotice(
                reason = UnbanWithheldReason.from(cause.code),
                servedMessage = cause.message,
                existingConversationId = cause.existingConversationId,
                retryDelay = UnbanRetryDelay.of(cause.retryAfter),
            )
        }
    }
}
