package me.meeshy.app.navigation

import android.net.Uri

/**
 * Optional `messageId` argument of the chat route: the message to scroll to and highlight when
 * a conversation is opened from a notification, a link, a widget or a shortcut. Absent = the
 * historical behaviour, so every old link keeps resolving.
 */
object ChatRouteArgs {
    const val HIGHLIGHT_MESSAGE_ID: String = "messageId"
    private const val BASE = "chat/"

    /** La conversation que désigne une route, et le message où atterrir. */
    data class Target(val conversationId: String, val messageId: String?)

    fun route(conversationId: String, highlightMessageId: String?): String {
        val base = "$BASE$conversationId"
        return if (highlightMessageId.isNullOrBlank()) base
        else "$base?$HIGHLIGHT_MESSAGE_ID=${Uri.encode(highlightMessageId)}"
    }

    /** L'inverse de [route] ; `null` quand la route n'est pas celle d'une conversation. */
    fun target(route: String): Target? {
        val conversationId = route.substringBefore('?').substringAfter(BASE, missingDelimiterValue = "")
        if (!route.startsWith(BASE) || conversationId.isBlank() || '/' in conversationId) return null
        val messageId = route.substringAfter("?$HIGHLIGHT_MESSAGE_ID=", missingDelimiterValue = "").substringBefore('&')
        return Target(conversationId, Uri.decode(messageId).takeIf { it.isNotBlank() })
    }
}
