package me.meeshy.app.conversations

/**
 * Le libellé unique que TalkBack lit pour une rangée (parité iOS `conversationAccessibilityLabel`):
 * nom, qui épie, aperçu, heure, non-lus, sourdine, épingle, synchro en attente, verrou, puis les points
 * d'engagement. Les morceaux arrivent déjà localisés; un morceau absent ou blanc ne laisse aucun trou.
 */
internal object ConversationRowAccessibility {

    fun label(
        title: String,
        preview: String?,
        time: String?,
        unread: String?,
        muted: String?,
        pinned: String?,
        locked: String?,
        points: String?,
        pendingSync: String? = null,
        peeked: String? = null,
    ): String = listOf(title, peeked, preview, time, unread, muted, pinned, pendingSync, locked, points)
        .filter { !it.isNullOrBlank() }
        .joinToString(", ")

    /**
     * Ce que la rangée dit de son aperçu : le brouillon se lit avec son étiquette, comme il se voit, et une traduction
     * s'annonce par [translated], le mot de la marque (#26432).
     */
    fun spokenPreview(preview: RowPreview, translated: String): String {
        val line = listOfNotNull(preview.draftLabel, preview.text).joinToString(" ")
        return if (preview.isTranslated) "$translated, $line" else line
    }
}
