package me.meeshy.sdk.model.battery

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * « TU AS LA CHARGE ? » côté Android — la lecture Kotlin du bas de `packages/shared/types/battery.ts` (`batteryAsk*`)
 * et de `battery-constants.ts` (`BATTERY_ASK_*`). Remplace « Demander un relevé » : le demandeur joint SON niveau
 * (`own`), le destinataire répond Oui ou Non et son niveau part UNE fois ; fermer la notification ou la modale n'envoie
 * rien. Les charges DESCENDANTES sont tolérantes : un champ inconnu est ignoré, une charge hors contrat est écartée.
 */
public object BatteryAskContract {
    /** `BATTERY_ASK_NOTIFICATION_TYPE`. */
    public const val NOTIFICATION_TYPE: String = "device_battery_ask"

    /** `BATTERY_ASK_NOTIFICATION_CATEGORY` (iOS) : la notification à deux actions. */
    public const val NOTIFICATION_CATEGORY: String = "MEESHY_BATTERY_ASK"

    /** `BATTERY_ASK_TTL_SECONDS` : la demande vit 15 minutes, puis disparaît. */
    public const val TTL_SECONDS: Int = 15 * 60

    /** `BATTERY_ERROR_CODES.ASK_GONE` (410) : expirée, déjà répondue, ou pas la mienne. */
    public const val ASK_GONE: String = "BATTERY_ASK_GONE"

    private val ASK_ID = Regex("^[0-9a-fA-F]{32}$")

    /** L'identifiant d'une demande : 32 caractères hexadécimaux. */
    public fun isAskId(value: String?): Boolean = value != null && ASK_ID.matches(value)
}

/** `BATTERY_ASK_ANSWERS`. */
public enum class BatteryAskAnswer(public val wire: String) {
    YES("yes"),
    NO("no");

    public companion object {
        public fun of(wire: String?): BatteryAskAnswer? = entries.firstOrNull { it.wire == wire }
    }
}

/** Le niveau joint à une demande ou rendu par une réponse ; [measuredAtMillis] `null` quand la notification ne le dit pas. */
public data class BatteryAskLevel(val level: Int, val charging: Boolean, val measuredAtMillis: Long?)

/** Le demandeur, tel que la passerelle le nomme. */
public data class BatteryAsker(val id: String, val username: String, val displayName: String?, val avatar: String?) {
    /** Le nom dit : le nom affiché, sinon le pseudo. */
    public val name: String get() = displayName?.trim()?.takeIf { it.isNotEmpty() } ?: username
}

/** Une demande reçue : « [asker] demande si tu as la charge », avec son niveau quand il l'a joint. */
public data class BatteryAsk(
    val askId: String,
    val askedAtMillis: Long?,
    val asker: BatteryAsker,
    val askerBattery: BatteryAskLevel?,
)

/** La réponse reçue par le demandeur : Oui ou Non, et le niveau du destinataire, une seule fois. */
public data class BatteryAskAnswered(
    val askId: String,
    val userId: String,
    val answer: BatteryAskAnswer,
    val battery: BatteryAskLevel,
    val answeredAtMillis: Long,
) {
    /**
     * Le niveau rendu, posé sur l'avatar de [userId] comme un état servi : en charge, critique à 5 % ou moins, sinon
     * « bas » au sens du contrat — la teinte, elle, suit le niveau ([BatteryPresentation.tone]).
     */
    public fun asState(): BatteryState = BatteryState(
        userId = userId,
        phase = when {
            battery.charging -> BatteryPhase.CHARGING
            battery.level <= BatteryContract.CRITICAL_THRESHOLD -> BatteryPhase.CRITICAL
            else -> BatteryPhase.LOW
        },
        level = battery.level,
        charging = battery.charging,
        lowPower = false,
        estimatedMinutes = null,
        measuredAtMillis = battery.measuredAtMillis ?: answeredAtMillis,
        deviceLabel = null,
    )
}

private fun String?.epochMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

private fun String?.cleanId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

/** `askerBattery` / `battery` : `{ level, charging, measuredAt }`. */
@Serializable
public data class BatteryAskLevelWire(
    val level: Int? = null,
    val charging: Boolean? = null,
    val measuredAt: String? = null,
) {
    public fun served(): BatteryAskLevel? {
        val servedLevel = level?.takeIf { it in 0..100 } ?: return null
        return BatteryAskLevel(servedLevel, charging ?: false, measuredAt.epochMillis())
    }
}

/** `batteryAskerSchema`. */
@Serializable
public data class BatteryAskerWire(
    val id: String? = null,
    val username: String? = null,
    val displayName: String? = null,
    val avatar: String? = null,
) {
    public fun served(): BatteryAsker? {
        val servedId = id.cleanId() ?: return null
        val servedUsername = username.cleanId() ?: return null
        return BatteryAsker(servedId, servedUsername, displayName.cleanId(), avatar.cleanId())
    }
}

/** `battery:asked` — au destinataire. Un niveau illisible n'écarte pas la demande : elle part sans glyphe. */
@Serializable
public data class BatteryAskedWire(
    val askId: String? = null,
    val askedAt: String? = null,
    val asker: BatteryAskerWire? = null,
    val askerBattery: BatteryAskLevelWire? = null,
) {
    public fun served(): BatteryAsk? {
        val id = askId?.trim()?.takeIf(BatteryAskContract::isAskId) ?: return null
        val servedAsker = asker?.served() ?: return null
        return BatteryAsk(id, askedAt.epochMillis(), servedAsker, askerBattery?.served())
    }
}

/** `battery:ask-answered` — au demandeur. Sans niveau lisible, la réponse est écartée (elle n'a rien à montrer). */
@Serializable
public data class BatteryAskAnsweredWire(
    val askId: String? = null,
    val userId: String? = null,
    val answer: String? = null,
    val battery: BatteryAskLevelWire? = null,
    val answeredAt: String? = null,
) {
    public fun served(): BatteryAskAnswered? {
        val id = askId?.trim()?.takeIf(BatteryAskContract::isAskId) ?: return null
        val servedUser = userId.cleanId() ?: return null
        val servedAnswer = BatteryAskAnswer.of(answer) ?: return null
        val servedBattery = battery?.served() ?: return null
        val at = answeredAt.epochMillis() ?: return null
        return BatteryAskAnswered(id, servedUser, servedAnswer, servedBattery, at)
    }
}

/** Le corps de `battery:ask` (`batteryAskPayloadSchema`, strict) : à qui, et MON niveau quand je le connais. */
@Serializable
public data class BatteryAskPayload(val userId: String, val own: BatteryReportBody? = null)

/** Le corps de `POST /relations/:userId/battery/ask` : `{ own? }`. */
@Serializable
public data class BatteryAskBody(val own: BatteryReportBody? = null)

/** Le corps de `battery:ask-answer` (`batteryAskAnswerPayloadSchema`, strict). */
@Serializable
public data class BatteryAskAnswerPayload(val askId: String, val answer: String, val report: BatteryReportBody)

/** Le corps de `POST /relations/battery/asks/:askId/answer` : `{ answer, report }`. */
@Serializable
public data class BatteryAskAnswerBody(val answer: String, val report: BatteryReportBody)

/** L'accusé d'une demande (`BatteryAskAck.data`). */
@Serializable
public data class BatteryAskAckWire(val askId: String? = null, val askedAt: String? = null)

/** L'accusé d'une réponse (`BatteryAskAnswerAck.data`). */
@Serializable
public data class BatteryAskAnswerAckWire(val answeredAt: String? = null)

/**
 * La notification `device_battery_ask` lue sur la charge `data` FCM (que des chaînes) : `askId`, `userId` (le demandeur),
 * `askerLevel`, `askerCharging` (`push-metadata-fields.ts`), et l'acteur sous les clés communes (`senderId`,
 * `senderUsername`, `senderDisplayName`, `senderAvatar`). Sans `askId` valide ni demandeur, rien ne s'ouvre.
 */
public object BatteryAskPush {
    public fun from(data: Map<String, String>): BatteryAsk? {
        fun text(key: String): String? = data[key]?.trim()?.takeIf { it.isNotEmpty() }
        if (text("type") != BatteryAskContract.NOTIFICATION_TYPE) return null
        val askId = text("askId")?.takeIf(BatteryAskContract::isAskId) ?: return null
        val askerId = text("userId") ?: text("senderId") ?: return null
        val displayName = text("senderDisplayName")
        val username = text("senderUsername") ?: displayName ?: return null
        val level = text("askerLevel")?.toIntOrNull()?.takeIf { it in 0..100 }
        val charging = when (text("askerCharging")?.lowercase()) {
            "true", "1" -> true
            else -> false
        }
        return BatteryAsk(
            askId = askId,
            askedAtMillis = null,
            asker = BatteryAsker(askerId, username, displayName, text("senderAvatar")),
            askerBattery = level?.let { BatteryAskLevel(it, charging, null) },
        )
    }
}

/** Le relevé qui part avec une demande ou une réponse : `batteryReportSchema`, mesuré maintenant. */
public object BatteryReportBodies {
    public fun of(reading: BatteryReading, nowMillis: Long, deviceLabel: String? = null): BatteryReportBody = BatteryReportBody(
        level = reading.level.coerceIn(0, 100),
        charging = reading.charging,
        lowPower = reading.lowPower,
        measuredAt = Instant.ofEpochMilli(nowMillis).toString(),
        deviceLabel = deviceLabel?.trim()?.takeIf { it.isNotEmpty() }?.take(BatteryContract.DEVICE_LABEL_MAX),
    )
}
