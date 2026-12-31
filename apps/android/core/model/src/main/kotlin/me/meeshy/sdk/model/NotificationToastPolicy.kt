package me.meeshy.sdk.model

import me.meeshy.sdk.model.battery.BatteryContract
import me.meeshy.sdk.model.phonereachability.PhoneReachabilityContract

/** What a real-time `notification:new` event should do to the in-app toast (feature-parity §M). */
public sealed interface NotificationToastDecision {
    /** Surface [notification] as a toast. */
    public data class Show(val notification: ApiNotification) : NotificationToastDecision

    /** The notification's conversation is open in some window — consumed silently. */
    public data object SuppressedActiveScreen : NotificationToastDecision

    /**
     * La conversation est protégée par un code : aucune bannière ne la signale app ouverte, directe ou de groupe
     * (#26802). La cloche et le compteur, eux, la comptent toujours, et la toucher là-bas mène au fil derrière le code.
     */
    public data object SuppressedProtectedConversation : NotificationToastDecision

    /** A duplicate delivery (APN + socket racing for the same event) within the dedup window. */
    public data object Deduplicated : NotificationToastDecision

    /** This type's per-type toggle is off. */
    public data object BlockedByPreferences : NotificationToastDecision

    /**
     * App ouverte, la SyncPill dit déjà ce type (`battery:changed`, `phone:unreachable`) : une
     * bannière en plus l'annoncerait deux fois. Le compteur et la cloche ne changent pas.
     */
    public data object AnnouncedBySyncPill : NotificationToastDecision
}

/**
 * Pure decision core for the in-app real-time notification banner — iOS `allowsInAppBanner` +
 * the conversation-open guard of `handleNewNotification`.
 *
 * **La bannière a sa propre règle, plus permissive que celle du push.** `pushEnabled` et la
 * fenêtre Ne pas déranger protègent l'attention de l'utilisateur ABSENT ; ici il est devant
 * l'écran, donc seuls restent : la conversation ouverte (dans N'IMPORTE QUELLE fenêtre — un
 * ENSEMBLE d'ids), la conversation protégée par un code, le dédoublonnage (précalculé par
 * l'appelant, [ToastDedupWindow]) et l'interrupteur PAR TYPE ([NotificationTypeToggle.isEnabled]).
 * Un post ou une story à l'écran ne supprime plus rien : **la conversation ouverte et la
 * conversation protégée sont les DEUX exceptions produit** (#26802).
 */
public object NotificationToastPolicy {

    private val SYNC_PILL_TYPES: Set<String> = setOf(
        BatteryContract.NOTIFICATION_TYPE,
        PhoneReachabilityContract.NOTIFICATION_TYPE,
    )

    public fun decide(
        notification: ApiNotification,
        openConversationIds: Set<String>,
        isDuplicateDelivery: Boolean,
        preferences: UserNotificationPreferences,
        isConversationProtected: Boolean = false,
    ): NotificationToastDecision {
        if (notification.type in SYNC_PILL_TYPES) return NotificationToastDecision.AnnouncedBySyncPill
        if (ActiveContextMatch.matchesOpenConversation(notification.context?.conversationId, openConversationIds)) {
            return NotificationToastDecision.SuppressedActiveScreen
        }
        if (isConversationProtected) return NotificationToastDecision.SuppressedProtectedConversation
        if (isDuplicateDelivery) return NotificationToastDecision.Deduplicated
        if (!NotificationTypeToggle.isEnabled(notification.type, preferences)) {
            return NotificationToastDecision.BlockedByPreferences
        }
        return NotificationToastDecision.Show(notification)
    }
}
