package me.meeshy.app.conversations

import me.meeshy.sdk.model.preview.PreviewEffect

/**
 * The resolved preview line for a conversation row plus whether it renders in the
 * conversation accent colour and its message-summary [kind]. Priority mirrors iOS
 * `ThemedConversationRow`: a live typing indicator supersedes an unsent draft,
 * which supersedes the last message. Typing paints in the accent; a draft paints its
 * label in the error colour and its body in the secondary ink (iOS `draftLine`); a plain
 * last message stays in the secondary text colour. [kind] is the classifier decision (used only when neither
 * typing nor draft applies) — the Compose row picks a kind-appropriate style
 * (icon + italic for EXPIRED/HIDDEN/VIEW_ONCE, timer badge for EPHEMERAL_ACTIVE).
 * Defaulted to STANDARD so a plain typing/draft path is trivially expressible.
 */
data class RowPreview(
    val text: String,
    val isAccent: Boolean,
    val kind: MessageSummaryKind = MessageSummaryKind.STANDARD,
    /** Set for a draft line: painted in the error colour before [text] (iOS `draftLine`). */
    val draftLabel: String? = null,
    /** The last message's applied effect (#16975) — only on the last-message line, never typing/draft. */
    val effect: PreviewEffect? = null,
    /** The last message id, keying the one-shot entrance of [effect]. */
    val messageId: String? = null,
    /** Set when the line says the call in progress (#24314): [text] is then its name, painted in the success green. */
    val call: RowCallLine? = null,
    /** The last message is shown translated (#26432): the bare translation glyph precedes [text], with no gesture. */
    val isTranslated: Boolean = false,
)

private fun DraftPreview.asRowPreview(): RowPreview =
    RowPreview(text = body.orEmpty(), isAccent = false, draftLabel = label)

/**
 * The "<name> is typing…" line for a row, or `null` when nobody is typing there (so the
 * caller falls back to the draft, then the last message). A `null`/blank name is treated
 * as "nobody" rather than formatting an empty name. [format] is the localized one-argument
 * template (e.g. `"%1$s is typing…"`).
 */
fun typingPreview(typingDisplayName: String?, format: String): String? {
    val name = typingDisplayName?.trim().orEmpty()
    if (name.isEmpty()) return null
    return format.format(name)
}

/**
 * Decides the row preview from the three candidate lines in priority order:
 * typing → draft → last message. [lastMessage] is always non-null (upstream degrades it
 * to a "no messages" label), so this never yields an empty preview.
 */
fun conversationRowPreview(
    typingLine: String?,
    draft: DraftPreview?,
    lastMessage: String,
): RowPreview = when {
    typingLine != null -> RowPreview(typingLine, isAccent = true)
    draft != null -> draft.asRowPreview()
    else -> RowPreview(lastMessage, isAccent = false)
}

/**
 * Kind-aware overload — the conversation-list row calls this so a summary
 * [SummaryLine.kind] (EXPIRED/HIDDEN/VIEW_ONCE/EPHEMERAL_ACTIVE) surfaces to
 * the Compose layer for kind-specific styling. Typing and draft still supersede
 * the summary; their kind stays STANDARD (their accent styling is the isAccent
 * flag, not the kind).
 *
 * A [call] in progress replaces the last message only (shared contract, priority 1 of
 * `composeConversationPreview`): as on iOS (`ConversationRowLine2Kind`), typing and draft are decided by
 * the row BEFORE the composed preview, so they keep line 2.
 */
fun conversationRowPreview(
    typingLine: String?,
    draft: DraftPreview?,
    summary: SummaryLine,
    call: RowCallLine? = null,
): RowPreview = when {
    typingLine != null -> RowPreview(typingLine, isAccent = true, kind = MessageSummaryKind.STANDARD)
    draft != null -> draft.asRowPreview()
    call != null -> RowPreview(call.text, isAccent = false, call = call)
    else -> RowPreview(
        summary.text,
        isAccent = false,
        kind = summary.kind,
        effect = summary.effect,
        messageId = summary.messageId,
        isTranslated = summary.isTranslated,
    )
}
