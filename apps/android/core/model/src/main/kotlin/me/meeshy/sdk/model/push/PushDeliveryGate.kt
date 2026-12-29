package me.meeshy.sdk.model.push

import me.meeshy.sdk.model.FocusFilterSnapshot
import me.meeshy.sdk.model.NotificationPreferencesFilter
import me.meeshy.sdk.model.UserNotificationPreferences
import java.time.LocalDateTime

/** What the push pipeline does with one decoded push. */
public sealed interface PushDelivery {

    /** Nothing is posted : the thread is on screen, or the live socket already serves the in-app toast. */
    public data object Suppress : PushDelivery

    /**
     * Posted quietly (silent channel : no banner, no sound) — the preferences refuse an alert
     * while the app is in the background. Mirror of the iOS NSE's `.passive` delivery : the
     * notification still lands in the tray, it just does not interrupt.
     */
    public data object Passive : PushDelivery

    /** A full alert, playing a sound only when [playSound]. */
    public data class Alert(val playSound: Boolean) : PushDelivery
}

/** Everything the gate reads besides the payload, sampled at reception. */
public data class PushDeliveryContext(
    val appInForeground: Boolean,
    val socketConnected: Boolean,
    val activeConversationId: String?,
    val preferences: UserNotificationPreferences,
    val focus: FocusFilterSnapshot = FocusFilterSnapshot.PERMISSIVE,
    val now: LocalDateTime,
    val isConversationProtected: Boolean = false,
)

/**
 * The single delivery gate of the push pipeline — iOS `NSEPreferencesGate` (background) and
 * `NotificationPresentationResolver` (foreground) in one pure rule. Order, first match wins :
 *  0. an SOS always rings ; a safety alert the gateway let through skips rule 3 (#26126) ;
 *  1. the conversation OPEN on screen, or PROTECTED by a code (foreground only : absent, the
 *     user still gets the sealed banner) ⇒ [PushDelivery.Suppress] (#26802) ;
 *  2. the live socket (foreground only : a background socket is never trusted) ⇒ Suppress ;
 *  3. push master, quiet hours, per-type toggle, Focus ([NotificationPreferencesFilter]) —
 *     a refusal suppresses in the foreground (exactly as before) and goes passive in the
 *     background (the notification lands silently in the tray, like iOS).
 */
public object PushDeliveryGate {

    /** Le SOS SONNE quoi qu'il arrive (`isBringPushDataType`, côté serveur) : aucune préférence, aucun premier plan. */
    private val RINGING_TYPES: Set<String> = setOf("sos_alert", "sos_ended", "sos_ack", "sos_emergency_number")

    /**
     * Les alertes de sécurité que le serveur a DÉJÀ jugées (push coupé, « Ne pas déranger », urgence, #26126) : arrivée
     * ici, l'alerte devait passer. L'appareil ne connaît pas l'urgence ; la rejuger tairait une chute détectée.
     */
    private val SERVER_JUDGED_TYPES: Set<String> =
        setOf("safety_alert", "safety_alert_cleared", "circle_signal", "circle_signal_cleared")

    public fun decide(payload: PushPayload, context: PushDeliveryContext): PushDelivery {
        if (payload.type in RINGING_TYPES) return PushDelivery.Alert(playSound = true)
        if (context.appInForeground) {
            val conversationId = payload.conversationId
            if (conversationId != null && conversationId == context.activeConversationId) return PushDelivery.Suppress
            if (context.isConversationProtected) return PushDelivery.Suppress
            if (context.socketConnected) return PushDelivery.Suppress
        }
        if (payload.type in SERVER_JUDGED_TYPES) return PushDelivery.Alert(playSound = context.preferences.soundEnabled)
        val allowed = NotificationPreferencesFilter.allowsNotification(
            preferences = context.preferences,
            rawType = payload.type,
            isDirectConversation = payload.isDirectConversation,
            focus = context.focus,
            at = context.now,
        )
        return when {
            allowed -> PushDelivery.Alert(playSound = context.preferences.soundEnabled)
            context.appInForeground -> PushDelivery.Suppress
            else -> PushDelivery.Passive
        }
    }
}
