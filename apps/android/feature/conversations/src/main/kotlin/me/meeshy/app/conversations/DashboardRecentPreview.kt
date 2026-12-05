package me.meeshy.app.conversations

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.resolvedLastMessagePreview

/**
 * La ligne d'aperçu d'une conversation récente du tableau de bord, composée par le MÊME site que la rangée de la
 * liste ([messageSummaryLine]) : le texte servi au Prisme du lecteur, le libellé d'un média, le placeholder d'un
 * message protégé et l'auteur d'un groupe. `null` quand il n'y a rien à dire.
 */
internal fun dashboardRecentPreview(
    conversation: ApiConversation,
    currentUserId: String?,
    preferredLanguages: List<String>,
    labels: LastMessagePreviewLabels,
    nowMillis: Long,
): String? {
    val message = conversation.lastMessage ?: return null
    return messageSummaryLine(
        message = message,
        currentUserId = currentUserId,
        showSender = conversation.type != "direct",
        labels = labels,
        nowMillis = nowMillis,
        resolvedContent = conversation.resolvedLastMessagePreview(preferredLanguages),
    ).text.takeIf { it.isNotBlank() }
}
