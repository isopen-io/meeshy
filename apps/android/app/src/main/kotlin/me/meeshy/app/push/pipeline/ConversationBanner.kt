package me.meeshy.app.push.pipeline

import android.app.Notification
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.Person

/** Un message de la bannière et son identité (`null` : posé avant que les messages la portent). */
internal data class BannerBubble(val messageId: String?, val message: NotificationCompat.MessagingStyle.Message)

/**
 * Une conversation de bannière, telle qu'on la lit dans le tiroir ou qu'on va l'y poser. L'identité de ses messages voyage
 * dans les extras de la NOTIFICATION, jamais dans ceux du message, que la plateforme ne garde pas sous Android 9.
 */
internal data class ConversationBanner(
    val user: Person,
    val title: CharSequence?,
    val isGroup: Boolean,
    val bubbles: List<BannerBubble>,
) {
    /**
     * Le texte d'après du message [messageId], à sa place et sous son horodatage, sans empiler l'ancien à côté. Message
     * non reconnu : la conversation reste telle quelle. `null` sans message lisible — rien à corriger.
     */
    fun corrected(messageId: String?, text: String): ConversationBanner? {
        if (bubbles.isEmpty()) return null
        return copy(
            bubbles = bubbles.takeLast(MAX_HISTORY).map { bubble ->
                if (messageId != null && bubble.messageId == messageId) bubble.copy(message = bubble.message.withText(text)) else bubble
            },
        )
    }

    /** La conversation sans le message [messageId]. */
    fun without(messageId: String): ConversationBanner = copy(bubbles = bubbles.filterNot { it.messageId == messageId })

    /** Pose cette conversation et l'identité de ses messages sur [builder]. */
    fun applyTo(builder: NotificationCompat.Builder): NotificationCompat.Builder = builder
        .setStyle(style())
        .addExtras(identities(bubbles.map { it.messageId }))

    private fun style(): NotificationCompat.MessagingStyle = NotificationCompat.MessagingStyle(user).also { style ->
        bubbles.forEach { style.addMessage(it.message) }
        if (isGroup) {
            style.isGroupConversation = true
            style.conversationTitle = title
        }
    }

    private fun NotificationCompat.MessagingStyle.Message.withText(text: String): NotificationCompat.MessagingStyle.Message =
        NotificationCompat.MessagingStyle.Message(text, timestamp, person).also { it.extras.putAll(extras) }

    companion object {
        const val MAX_HISTORY = 8

        /** Les identités des messages de la bannière, dans leur ordre : une correction ou un départ retrouve le sien. */
        private const val MESSAGE_IDS_KEY = "meeshy.messageIds"

        /** Les extras qui nomment les messages d'une bannière, un message sans identité y gardant sa place. */
        fun identities(messageIds: List<String?>): Bundle =
            Bundle().apply { putStringArrayList(MESSAGE_IDS_KEY, ArrayList(messageIds.map { it.orEmpty() })) }

        /** Les messages que [posted] nomme, dans leur ordre. */
        fun messageIds(posted: Notification): List<String> = posted.extras.getStringArrayList(MESSAGE_IDS_KEY).orEmpty()

        /** La conversation posée dans [posted], chaque message avec son identité ; `null` sans style de conversation. */
        fun of(posted: Notification): ConversationBanner? {
            val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(posted) ?: return null
            val ids = messageIds(posted).takeIf { it.size == style.messages.size }
            val bubbles = style.messages.mapIndexed { index, message -> BannerBubble(ids?.get(index)?.takeIf(String::isNotEmpty), message) }
            return ConversationBanner(style.user, style.conversationTitle, style.isGroupConversation, bubbles)
        }
    }
}
