package me.meeshy.sdk.model.push

/**
 * La bannière d'une conversation verrouillée ne dit ni quoi, ni qui, ni où (#26800) : miroir de
 * `NSEAttachmentPolicy.sealingLockedConversation` et `leaveUnnamed` (iOS).
 *
 * Sa charge ne garde QUE ce qui route (conversation, message, contenu), date et compte, et DÉCLARE une protection
 * ([LOCKED_LOC_KEY]) : noms, texte, aperçu, média, avatar et actions n'existent plus pour ce qui compose la bannière. Une
 * liste d'ADMISSION, jamais d'exclusion : une clé qu'une passerelle future ajoutera est refusée par défaut.
 */
public object PushConversationLockSeal {

    /** La clé du libellé d'une conversation verrouillée — la même que celle de la NSE iOS. */
    public const val LOCKED_LOC_KEY: String = "notification.locked_conversation"

    private const val LOC_KEY = "notificationLocKey"

    private val ADMITTED = setOf(
        "type", "notificationId", "conversationId", "conversationType", "messageId",
        "postId", "postType", "commentId", "parentCommentId", "route", "communityId", "contentId", "contentType",
        "senderId", "unreadCount", "conversationUnread", "createdAt", "ephemeralDuration", "effectFlags",
        "replacesNotificationId", "replacesActorSubject", "reproduced", "recipientUserId", "conversationEncryptionMode",
    )

    public fun seal(data: Map<String, String>): Map<String, String> =
        data.filterKeys(ADMITTED::contains) + (LOC_KEY to LOCKED_LOC_KEY)

    public fun isSealed(payload: PushPayload): Boolean = payload.notificationLocKey == LOCKED_LOC_KEY
}
