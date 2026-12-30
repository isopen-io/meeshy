package me.meeshy.sdk.model.push

import me.meeshy.sdk.model.call.group.GroupCallEvidence
import java.time.Instant

/** Ce que « Rappeler » compose : la conversation de l'appel manqué, son média, le nom à afficher, et si elle réunit un groupe. */
public data class PushCallBack(val conversationId: String, val isVideo: Boolean, val name: String?, val isGroup: Boolean)

/**
 * Les actions d'une bannière : « Répondre » (saisie en ligne) et « Marquer comme lu » sur un message,
 * « Commenter » (saisie en ligne) sur une notification sociale commentable, « Rappeler » sur un appel manqué.
 */
public data class PushActionOffer(
    val reply: Boolean,
    val markRead: Boolean,
    val comment: Boolean = false,
    val callBack: PushCallBack? = null,
) {
    val any: Boolean get() = reply || markRead || comment || callBack != null

    public companion object {
        public val NONE: PushActionOffer = PushActionOffer(reply = false, markRead = false)
    }
}

/**
 * Ce qu'une bannière de message peut offrir et montrer de son expéditeur. Reprend les règles de
 * la coque Capacitor (`NotificationBannerRules.java` : types de message répondables, identifiant
 * de conversation sans chemin) et celles d'iOS (catégories message/mention de `AppDelegate`).
 *
 * Un message PROTÉGÉ (éphémère, vue unique, flouté, chiffré : [PushPayload.mediaMayTravel] faux)
 * n'offre aucune action — répondre ou marquer lu depuis l'écran verrouillé sortirait le message du
 * cadre que sa protection lui a posé. Le texte de la bannière n'est JAMAIS recalculé ici : la
 * passerelle l'a servi dans la langue du lecteur.
 */
public object PushNotificationActions {

    /** JUMEAU de `REPLYABLE_TYPES` (`sw-push.js`, `NotificationBannerRules.TYPES`), plus la mention courte. */
    private val MESSAGE_TYPES = setOf(
        "new_message", "message_reply", "reply", "user_mentioned", "mention", "message_forwarded", "voicemail",
    )

    /** JUMEAU de `SHARE_LINK_KEY` (`NotificationBannerRules.KEY`) : un identifiant, jamais un chemin. */
    private val KEY = Regex("^[A-Za-z0-9_-]{1,100}$")

    public fun isMessage(payload: PushPayload): Boolean =
        payload.type?.lowercase() in MESSAGE_TYPES && payload.conversationId?.let(KEY::matches) == true

    /**
     * JUMEAU de `commentableSocialTypes` (`NotificationPayloadHelpers.swift`) : les commentaires, fils de réponses et
     * publications d'un ami. Réactions, j'aime, humeurs et nouvelles stories n'offrent pas de bouton « Commenter ».
     */
    private val COMMENTABLE_TYPES = setOf(
        "post_comment",
        "comment_reply",
        "story_new_comment",
        "story_thread_reply",
        "friend_story_comment",
        "friend_new_post",
    )

    /** JUMEAU de `threadReplyTypes` (`NotificationActionHandler.threadedParentCommentId`) : `friend_new_post` commente à la racine. */
    private val THREAD_TYPES = COMMENTABLE_TYPES - "friend_new_post"

    /** JUMEAU de `CallBackRequest.callBackNotificationTypes` (iOS) et de `CALL_BACK_TYPES` (`sw-push.js`). */
    private val CALL_BACK_TYPES = setOf("missed_call", "call_missed", "call_declined")

    public fun isCommentable(payload: PushPayload): Boolean =
        payload.type?.lowercase() in COMMENTABLE_TYPES && payload.postId?.let(KEY::matches) == true

    /** Le commentaire est une réponse à CELUI de la notification (fil), sinon un commentaire racine ; un `commentId` absent dégrade en racine. */
    public fun threadedParentCommentId(type: String?, notifiedCommentId: String?): String? =
        notifiedCommentId?.takeIf { type?.lowercase() in THREAD_TYPES && it.isNotBlank() && KEY.matches(it) }

    /**
     * [conversationLocked] : une conversation verrouillée par code n'offre AUCUNE action rapide (iOS
     * `LockedConversationNotificationCategory`) — « Répondre » écrirait dans le coffre et « Marquer comme lu » le lirait,
     * depuis l'écran verrouillé, sans le code. Toucher la bannière ouvre la conversation, que la porte du routeur garde.
     */
    public fun offer(payload: PushPayload, conversationLocked: Boolean = false): PushActionOffer {
        if (conversationLocked) return PushActionOffer.NONE
        val callBack = callBackOf(payload)
        return when {
            callBack != null -> PushActionOffer(reply = false, markRead = false, callBack = callBack)
            isMessage(payload) && payload.mediaMayTravel -> PushActionOffer(reply = true, markRead = true)
            isCommentable(payload) -> PushActionOffer(reply = false, markRead = false, comment = true)
            else -> PushActionOffer.NONE
        }
    }

    /**
     * Le rappel d'un appel manqué, comme iOS `CallBackRequest` : il part vers la conversation que la notification nomme,
     * dans le média de l'appel (`isVideo` absent : audio). iOS le propose aussi pour un groupe ; l'appel s'y nomme alors
     * par la conversation, et non par celui qui avait sonné. Sans conversation lisible, rien à composer.
     */
    private fun callBackOf(payload: PushPayload): PushCallBack? {
        if (payload.type?.lowercase() !in CALL_BACK_TYPES) return null
        val conversationId = payload.conversationId?.takeIf(KEY::matches) ?: return null
        val isGroup = GroupCallEvidence.fromConversationType(payload.conversationType)
        return PushCallBack(
            conversationId = conversationId,
            isVideo = payload.isVideo == true,
            name = if (isGroup) payload.conversationTitle else payload.senderDisplayName ?: payload.senderUsername,
            isGroup = isGroup,
        )
    }

    /** Le nom de celui qui écrit : nom d'affichage, puis pseudo, puis le titre servi. */
    public fun senderName(payload: PushPayload): String? =
        payload.senderDisplayName ?: payload.senderUsername ?: payload.title

    /** L'heure serveur du message ; à défaut l'instant de réception, pour que la bulle se range au bon endroit. */
    public fun timestampMillis(payload: PushPayload, nowMillis: Long): Long =
        payload.createdAt?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: nowMillis
}
