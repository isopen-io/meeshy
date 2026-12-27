package me.meeshy.app.conversations

import me.meeshy.sdk.model.ApiConversationLastMessage
import me.meeshy.sdk.model.ConversationDraft
import me.meeshy.sdk.model.isMeaningful
import me.meeshy.sdk.model.media.MediaKindLabel
import me.meeshy.sdk.model.media.MediaKindStrings
import me.meeshy.sdk.model.preview.previewEffectOf

data class LastMessagePreviewLabels(
    val photo: String,
    val video: String,
    val voice: String,
    val file: String,
    val location: String,
    val none: String,
    val you: String,
    val senderFormat: String,
    val draftPrefix: String,
    // Kind-aware labels (parity with iOS `LastMessageSummaryKind` —
    // `packages/MeeshySDK/Sources/MeeshySDK/Models/LastMessageSummaryKind.swift`).
    // Defaults let existing callers stay compile-compatible while a locale that
    // hasn't shipped the strings yet transparently falls back to the sender-prefixed
    // body (see `messageSummaryLine`) rather than a blank row.
    val expired: String = "",
    val hidden: String = "",
    val viewOnce: String = "",
    /** The bare « Draft » a text-less draft says (iOS `draft.label`); blank falls back to [draftPrefix]. */
    val draftLabel: String = "",
    /** « Message chiffré » : a message this device cannot open (#13110); blank falls back to [none]. */
    val encrypted: String = "",
    /** « Sticker » (iOS `attachment.sticker`, #14389); blank falls back to the media-type label. */
    val sticker: String = "",
    /** La table qui dit un audio selon sa nature déclarée (#21179) ; `null` garde [voice] pour tout audio. */
    val mediaKinds: MediaKindStrings? = null,
)

/**
 * A row's draft line, as iOS `LentilleConversationRow.draftLine` paints it: a [label] in the
 * error colour, then the draft's own [body] in the secondary ink. `null` [body] is a draft with
 * no text (an armed reply): the row then says the bare label (« Brouillon »), never a prefix
 * followed by an ellipsis.
 */
data class DraftPreview(val label: String, val body: String?)

/**
 * The draft line for a conversation row, or `null` when [draft] is absent or inert (so the
 * caller falls back to [lastMessagePreview]). A meaningful draft wins over the last message:
 * its trimmed text under [LastMessagePreviewLabels.draftPrefix] (`draft.label_prefix`), or the
 * bare [LastMessagePreviewLabels.draftLabel] (`draft.label`) when it holds no text.
 */
fun draftPreview(
    draft: ConversationDraft?,
    labels: LastMessagePreviewLabels,
): DraftPreview? {
    if (draft == null || !draft.isMeaningful) return null
    val text = draft.text.trim()
    return if (text.isEmpty()) {
        DraftPreview(label = labels.draftLabel.ifBlank { labels.draftPrefix }, body = null)
    } else {
        DraftPreview(label = labels.draftPrefix, body = text)
    }
}

/**
 * Rich last-message preview for a conversation row — port of the iOS
 * attachment-kind labels (📷 Photo / 🎬 Vidéo / 🎵 Message vocal / 📎 Fichier /
 * 📍 Localisation): a caption always wins over the type label, and group rows
 * prefix the sender ("Vous" for the current user).
 *
 * [resolvedContent] is the message's text AFTER the Prisme Linguistique
 * ([me.meeshy.sdk.model.resolvedLastMessagePreview]) — the reader's language when the
 * server shipped a translation for it, the original otherwise. It replaces
 * [ApiConversationLastMessage.content] and nothing else: the media-type labels below
 * are reached only when there is no text at all, so there is nothing to translate
 * there (same boundary the web twin draws in `formatLastMessage`). `null` — the default
 * — keeps the raw content, which is what every caller that has no reader prism at hand
 * (the widgets, the preview card, which resolves per message on its own) needs.
 */
fun lastMessagePreview(
    message: ApiConversationLastMessage?,
    currentUserId: String?,
    showSender: Boolean,
    labels: LastMessagePreviewLabels,
    resolvedContent: String? = null,
): String {
    if (message == null) return labels.none
    val body = stickerBody(message, labels) ?: (resolvedContent ?: message.content)?.trim().orEmpty().ifEmpty {
        when (message.messageType) {
            "image" -> labels.photo
            "video" -> labels.video
            "audio" -> audioBody(message, labels)
            "file" -> labels.file
            "location" -> labels.location
            else -> ""
        }
    }
    if (body.isEmpty()) return labels.none
    if (!showSender) return body
    val sender = when {
        currentUserId != null && message.senderId == currentUserId -> labels.you
        else -> message.senderName?.takeIf { it.isNotBlank() }
    }
    return if (sender == null) body else labels.senderFormat.format(sender, body)
}

/** Un audio dit ce qu'il est quand sa nature est déclarée (talkie, messagerie, fichier nommé) ; sinon « Message vocal ». */
private fun audioBody(message: ApiConversationLastMessage, labels: LastMessagePreviewLabels): String {
    val kinds = labels.mediaKinds ?: return labels.voice
    val pieces = message.attachments.orEmpty()
    val audio = pieces.firstOrNull { it.mimeType?.startsWith("audio/") == true } ?: pieces.firstOrNull()
    return MediaKindLabel.audioSummary(audio?.audioKind, audio?.originalName, kinds)
}

/**
 * A sticker leaves as an `image` carrying `metadata.sticker`, which the gateway hoists onto the row
 * (`lastMessage.sticker`, #10752): its presence alone tells it from a photo. Like iOS
 * `ConversationPreviewBody.of`, the row says the sticker's alternative text, else « Sticker ».
 */
private fun stickerBody(message: ApiConversationLastMessage, labels: LastMessagePreviewLabels): String? {
    if (message.sticker == null && message.messageType != "sticker") return null
    val alt = message.attachments?.firstOrNull()?.alt?.trim()
    return alt?.takeIf { it.isNotEmpty() } ?: labels.sticker.takeIf { it.isNotBlank() }
}

/**
 * Composes the row's summary line once typing/draft have been ruled out. The
 * returned [SummaryLine] carries both the display text and the classified
 * [MessageSummaryKind] so the Compose row can pick a kind-appropriate style
 * (icon, italic, colour) without re-classifying.
 *
 * Sender-prefix rules — parity with iOS `ThemedConversationRow.lastMessagePreviewView`:
 *   * [MessageSummaryKind.EXPIRED]: label alone, no sender prefix (the message is gone).
 *   * [MessageSummaryKind.HIDDEN] / [MessageSummaryKind.VIEW_ONCE]: sender-prefixed
 *     when [showSender] is true, so a group row still tells you *who* posted the
 *     hidden / view-once content.
 *   * [MessageSummaryKind.EPHEMERAL_ACTIVE] / [MessageSummaryKind.STANDARD]: reuse
 *     [lastMessagePreview] verbatim — same media-type body + sender-prefix rule.
 *
 * [isTranslated]: [resolvedContent] is a translation. The line says so ([SummaryLine.isTranslated]) only when it shows
 * that text, never for an ephemeral message.
 *
 * A blank kind-specific label (partial locale) transparently falls through to the
 * standard body path — a partial translation must not leave the row visually empty.
 */
fun messageSummaryLine(
    message: ApiConversationLastMessage?,
    currentUserId: String?,
    showSender: Boolean,
    labels: LastMessagePreviewLabels,
    nowMillis: Long,
    resolvedContent: String? = null,
    isTranslated: Boolean = false,
): SummaryLine {
    val kind = MessageSummaryKind.of(message, nowMillis)
    val showsText = message != null && kind == MessageSummaryKind.STANDARD &&
        stickerBody(message, labels) == null && !resolvedContent.isNullOrBlank()
    return summaryLineOf(message, currentUserId, showSender, labels, kind, resolvedContent)
        .copy(effect = previewEffectOf(message, nowMillis), messageId = message?.id, isTranslated = isTranslated && showsText)
}

private fun summaryLineOf(
    message: ApiConversationLastMessage?,
    currentUserId: String?,
    showSender: Boolean,
    labels: LastMessagePreviewLabels,
    kind: MessageSummaryKind,
    resolvedContent: String?,
): SummaryLine {
    return when (kind) {
        MessageSummaryKind.STANDARD, MessageSummaryKind.EPHEMERAL_ACTIVE -> SummaryLine(
            text = lastMessagePreview(message, currentUserId, showSender, labels, resolvedContent),
            kind = kind,
        )
        // EXPIRED / HIDDEN / VIEW_ONCE do not render the message text: their body is a
        // kind label, so there is nothing for the Prisme to resolve. The partial-locale
        // fall-through keeps its existing behaviour untouched — widening it is a
        // decision about what a hidden row may show, not part of this rule.
        MessageSummaryKind.EXPIRED -> SummaryLine(
            text = labels.expired.takeIf { it.isNotBlank() }
                ?: lastMessagePreview(message, currentUserId, showSender = false, labels),
            kind = kind,
        )
        MessageSummaryKind.HIDDEN -> SummaryLine(
            text = kindLabelWithSender(message, currentUserId, showSender, labels, labels.hidden),
            kind = kind,
        )
        MessageSummaryKind.VIEW_ONCE, MessageSummaryKind.AFTER_READ -> SummaryLine(
            text = kindLabelWithSender(message, currentUserId, showSender, labels, labels.viewOnce),
            kind = kind,
        )
        MessageSummaryKind.ENCRYPTED -> SummaryLine(
            text = kindLabelWithSender(message, currentUserId, showSender, labels, labels.encrypted.ifBlank { labels.none }),
            kind = kind,
        )
    }
}

private fun kindLabelWithSender(
    message: ApiConversationLastMessage?,
    currentUserId: String?,
    showSender: Boolean,
    labels: LastMessagePreviewLabels,
    kindLabel: String,
): String {
    val body = kindLabel.takeIf { it.isNotBlank() }
        ?: return lastMessagePreview(message, currentUserId, showSender, labels)
    if (!showSender || message == null) return body
    val sender = when {
        currentUserId != null && message.senderId == currentUserId -> labels.you
        else -> message.senderName?.takeIf { it.isNotBlank() }
    }
    return if (sender == null) body else labels.senderFormat.format(sender, body)
}
