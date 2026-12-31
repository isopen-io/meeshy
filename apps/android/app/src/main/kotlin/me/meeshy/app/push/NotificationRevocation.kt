package me.meeshy.app.push

/**
 * Le push de CONTRÔLE `notification_revoked` — une bannière déjà livrée que le
 * serveur retire (réaction défaite, message / post / commentaire supprimé).
 * Data-only, donc TOUJOURS remis à `onMessageReceived`, app tuée comprise —
 * contrairement au push nominal, rendu par le système sans passer par l'app.
 *
 * Contrat (gateway `services/notifications/notificationRevocationPush.ts`,
 * partagé par iOS et le web) :
 *
 *   data.type            = "notification_revoked"
 *   data.notificationIds = "<id1>,<id2>,…"
 *   data.conversationIds = "<c1>,,<c3>"   — même ordre ; vide sans conversation ;
 *                                            absent si aucune ligne n'en porte
 *   data.types           = "new_message,message_reaction,…"  — même ordre ;
 *                          le TYPE de chaque ligne retirée, qui dit sous quel
 *                          index sa bannière a été posée. Absent d'un gateway
 *                          antérieur : on ne révoque alors QUE par notification.
 *
 * Pur et total : aucune dépendance Android, exécutable sur la JVM.
 */
data class NotificationRevocation(
    val notificationIds: List<String>,
    /** Alignée sur [notificationIds] quand présente ; `""` sans conversation. */
    val conversationIds: List<String>,
    /** Alignée sur [notificationIds] quand présente ; `""` quand le type est inconnu. */
    val types: List<String>,
) {
    /**
     * Les ids `NotificationManager` à annuler : celui de CHAQUE notification, et
     * celui d'une conversation UNIQUEMENT quand la ligne retirée est de ces
     * types qui indexent leur bannière par conversation
     * ([ConversationIndexedNotifications]).
     *
     * Sans cette condition, révoquer une réaction — qui porte le
     * `conversationId` du message réagi — annulait la bannière du DERNIER
     * message de cette conversation : un message valide, jamais lu, que plus
     * rien ne rappelle. Annuler un id absent, lui, est un no-op.
     *
     * Reste assumé, et seulement pour un ARRIVAGE de message : annuler la
     * conversation retire aussi la bannière d'un message PLUS RÉCENT du même
     * fil, puisque c'est le même index — c'est le prix du remplacement par
     * conversation, et il ne se paie plus que là où ce remplacement a lieu.
     */
    fun notificationManagerIds(): List<Int> {
        val byNotification = notificationIds.map(MessageNotificationId::forNotification)
        val byConversation = notificationIds.indices.mapNotNull { index ->
            MessageNotificationId.forConversation(
                type = types.getOrNull(index),
                conversationId = conversationIds.getOrNull(index),
            )
        }
        return (byNotification + byConversation).distinct()
    }

    /**
     * Les TAGS des bannières que FCM a rendues lui-même (app en arrière-plan ou
     * tuée) : `android.notification.tag = threadId || notificationId`, id 0.
     * [notificationManagerIds] ne les atteint pas — `cancel(int)` vise le tag
     * nul. Même règle de conversation que les entiers.
     */
    fun systemRenderedTags(): List<String> {
        val byConversation = notificationIds.indices.mapNotNull { index ->
            conversationIds.getOrNull(index)?.trim()?.takeIf {
                it.isNotEmpty() && ConversationIndexedNotifications.replacesBannerOfItsConversation(types.getOrNull(index))
            }
        }
        return (notificationIds + byConversation).distinct()
    }
}

object NotificationRevocationParser {
    const val TYPE = "notification_revoked"

    /** `null` pour toute autre charge, ou une révocation sans id. */
    fun parse(data: Map<String, String>): NotificationRevocation? {
        if (data["type"] != TYPE) return null
        val ids = data["notificationIds"]?.split(',')?.filter { it.isNotEmpty() }.orEmpty()
        if (ids.isEmpty()) return null
        val conversations = data["conversationIds"]?.split(',').orEmpty()
        val types = data["types"]?.split(',').orEmpty()
        return NotificationRevocation(notificationIds = ids, conversationIds = conversations, types = types)
    }
}

/**
 * Les types de notification dont la bannière REMPLACE la précédente de la même
 * conversation — un vrai NOUVEL ARRIVAGE de message, le seul cas où l'écrasement
 * est le comportement voulu (une conversation = une bannière, la plus récente).
 *
 * Tout le reste porte pourtant un `conversationId` non vide dès que son objet
 * vit dans une conversation : le gateway pose
 * `data.conversationId = context.conversationId || ''` pour TOUS les types
 * (`NotificationService.createNotification`), réactions et mentions comprises.
 * Les indexer par conversation leur ferait partager l'index du message courant
 * — deux bannières qui s'écrasent, et une révocation qui détruit la mauvaise.
 *
 * Source des valeurs : `NotificationTypeEnum` (`packages/shared/types/notification.ts`),
 * produites par `createMessageNotification` (`new_message`) et
 * `createReplyNotification` (`message_reply`), et la messagerie d'appel manqué
 * (`voicemail`, #21239) qu'une 3.1.1 reçoit sous son propre type. Une MENTION n'en est pas : sa
 * bannière nomme la mention, pas le fil, et le serveur la révoque à part.
 */
object ConversationIndexedNotifications {
    private val TYPES = setOf("new_message", "message_reply", "voicemail")

    fun replacesBannerOfItsConversation(type: String?): Boolean = type != null && type in TYPES
}

/**
 * L'index `NotificationManager` d'une bannière — le SEUL site qui le calcule,
 * pour que l'affichage (`showNotification`) et la révocation annulent le même.
 *
 * La conversation d'abord, mais SEULEMENT pour un arrivage de message : sa
 * bannière remplace la précédente du même fil. Sinon la notification elle-même,
 * y compris quand la charge porte une conversation — sans quoi une réaction, un
 * commentaire ou une mention s'écraseraient mutuellement avec le message
 * courant. Un `notificationId` absent (charge d'un gateway antérieur) retombe
 * sur `0`, comme avant.
 *
 * Un message ÉPHÉMÈRE ([of] avec `ephemeral`) a sa propre bannière : son délai (`setTimeoutAfter`) retire la bannière
 * ENTIÈRE, et sous l'index de la conversation elle emportait avec elle les messages ordinaires non lus qu'elle
 * regroupait. La révocation serveur l'atteint toujours, car elle annule aussi par `notificationId`.
 */
object MessageNotificationId {
    fun of(type: String?, conversationId: String?, notificationId: String?, ephemeral: Boolean = false): Int =
        if (ephemeral) forNotification(notificationId) else forConversation(type, conversationId) ?: forNotification(notificationId)

    /** `null` quand ce type n'indexe PAS sa bannière par conversation. */
    fun forConversation(type: String?, conversationId: String?): Int? = conversationId
        ?.takeIf { it.isNotBlank() && ConversationIndexedNotifications.replacesBannerOfItsConversation(type) }
        ?.hashCode()

    fun forNotification(notificationId: String?): Int =
        notificationId?.takeIf { it.isNotBlank() }?.hashCode() ?: 0

    /** L'index d'une bannière posée pour un AUTRE compte enregistré (#21303) : jamais celui du compte actif. */
    fun forAccount(index: Int, accountId: String): Int = 31 * index + accountId.hashCode()
}

/**
 * La conversation d'une bannière de MESSAGE, posée dans ses extras quel que soit son index : un éphémère a le sien
 * ([MessageNotificationId.of]), et « conversation ouverte ou lue ailleurs » doit l'atteindre aussi — sans quoi sa
 * bannière restait jusqu'à son délai, jusqu'à 24 h, sur un message déjà lu.
 */
object ConversationBannerExtra {
    const val KEY = "meeshy.conversationId"

    /** La conversation dont parle une bannière de TOUT type (réaction, mention, appel manqué) : un code posé l'atteint (#26800). */
    const val ABOUT_KEY = "meeshy.aboutConversationId"

    /** Le compte à qui elle est, quand le push le nomme : seuls ses codes à lui la retirent (#20764). */
    const val ACCOUNT_KEY = "meeshy.accountId"

    /** Posée neutre, sous le scellé d'un code : elle ne nomme rien, et reste. */
    const val SEALED_KEY = "meeshy.sealed"

    fun of(type: String?, conversationId: String?): String? = conversationId
        ?.takeIf { it.isNotBlank() && ConversationIndexedNotifications.replacesBannerOfItsConversation(type) }
}
