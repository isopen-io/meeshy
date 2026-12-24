package me.meeshy.sdk.model.composer

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.mediahub.ConversationMediaKind

/** Une page de `GET /attachments/search` : les pièces de mes conversations, sans contenu protégé ni chiffré. */
@Serializable
data class SharedMediaPage(val attachments: List<SharedMediaItem> = emptyList())

/** Une pièce servie (iOS `ConversationSourceView.Item`). */
@Serializable
data class SharedMediaItem(
    val id: String,
    val messageId: String? = null,
    val conversationId: String? = null,
    val originalName: String? = null,
    val mimeType: String = "",
    val fileSize: Long = 0,
    val fileUrl: String = "",
    val thumbnailUrl: String? = null,
    val uploadedBy: String? = null,
    val createdAt: String? = null,
    val senderName: String? = null,
    val conversationTitle: String? = null,
) {
    /** `null` sans adresse, ou sans la conversation dont le verrou se juge : ce qu'on ne peut pas vérifier ne se montre pas. */
    fun asShareableFile(): ShareableFile? {
        val conversation = conversationId?.takeIf(String::isNotEmpty) ?: return null
        if (fileUrl.isEmpty()) return null
        return ShareableFile(
            attachmentId = id,
            conversationId = conversation,
            senderId = uploadedBy,
            senderName = senderName?.takeIf(String::isNotBlank),
            name = originalName?.takeIf(String::isNotBlank) ?: id,
            mimeType = mimeType,
            fileUrl = fileUrl,
            fileSize = fileSize,
            kind = ConversationMediaKind.ofMime(mimeType),
            passedAtMillis = isoToEpochMillisOrNull(createdAt) ?: 0L,
            conversationTitle = conversationTitle?.takeIf(String::isNotBlank),
            thumbnailUrl = thumbnailUrl?.takeIf(String::isNotEmpty),
            messageId = messageId?.takeIf(String::isNotEmpty),
        )
    }
}

/** Ce qu'une puce servie demande : sa famille et le texte cherché (iOS `ConversationSourceQuery`). */
data class SharedMediaAsk(val filter: ComposerFilesFilter, val text: String) {
    /** Une famille se liste sans frappe ; Conversations attend un nom. */
    val asks: Boolean get() = filter.family != null || text.isNotEmpty()

    /** Une famille listée sans frappe : la seule forme qui se garde sur l'appareil. */
    val isListing: Boolean get() = text.isEmpty()

    companion object {
        /** `null` pour une puce que l'appareil sert seul. */
        fun of(filter: ComposerFilesFilter, text: String): SharedMediaAsk? =
            if (filter.isServed) SharedMediaAsk(filter, text.trim()) else null
    }
}
