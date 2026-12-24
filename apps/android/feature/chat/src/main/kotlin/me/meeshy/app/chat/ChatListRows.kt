package me.meeshy.app.chat

import me.meeshy.ui.component.focal.FocalConversationStartRow
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.link.LinkPreviewCache
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.component.kit.MeeshyProgressRingTint
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Renders one [ChatListItem] of the chat list: a day separator, the unread boundary, the
 * end-to-end-encryption notice or a message row. The `when` is exhaustive over the sealed
 * type, so a new kind of row cannot be added without being drawn here.
 */
@Composable
internal fun ChatListRow(
    item: ChatListItem,
    accentColor: Color,
    mentionDisplayNames: Map<String, String>?,
    highlightTerm: String?,
    replyThreads: ReplyThreads,
    linkPreviewStore: LinkPreviewStore,
    linkPreviewCache: LinkPreviewCache,
    actions: ChatMessageRowActions,
    audioPlayer: ChatVoicePlayback? = null,
    isGroup: Boolean = true,
    canWrite: Boolean = true,
    /** Script / Focal : la rangée plate au lieu de la bulle. */
    flat: Boolean = false,
    metaAlpha: () -> Float = { 0f },
    /** Focal : cette rangée est l'élue de la scène, sa loupe vaut [focalScale]. */
    focalElected: Boolean = false,
    focalScale: Float = 1f,
    /** Le mode sélection est ouvert (#13294) ; [selectedIds] est lu pour CETTE rangée seule. */
    selecting: Boolean = false,
    selectedIds: Set<String> = emptySet(),
    translatingLanguages: Set<String> = emptySet(),
    /** Le message que l'overlay d'appui long présente : sa cellule s'efface pendant ce temps. */
    overlayMessageId: String? = null,
    /** #16420 — le consentement vocal manque : la note se pose sous MES vocaux ([withVoiceConsent]). */
    voiceConsentMissing: Boolean = false,
) {
    when (item) {
        is ChatListItem.DayHeader -> DaySeparator(item.dayMillis)
        is ChatListItem.UnreadSeparator -> UnreadSeparatorRow(item.count)
        is ChatListItem.EncryptionNotice -> EncryptionNoticeRow(accentColor)
        is ChatListItem.ConversationStart -> ConversationStartListRow(item)
        is ChatListItem.Message -> {
            val row: @Composable () -> Unit = {
                ChatMessageRow(
                    bubble = item.bubble.inConversation(isGroup).withVoiceConsent(voiceConsentMissing),
                    accentColor = accentColor,
                    mentionDisplayNames = mentionDisplayNames,
                    highlightTerm = highlightTerm,
                    replyCount = replyThreads.threadFor(item.bubble.messageId)?.count,
                    linkPreviewStore = linkPreviewStore,
                    linkPreviewCache = linkPreviewCache,
                    actions = actions,
                    audioPlayer = audioPlayer,
                    canWrite = canWrite,
                    flat = flat,
                    metaAlpha = metaAlpha,
                    focalElected = focalElected,
                    focalScale = focalScale,
                    selecting = selecting,
                    translatingLanguages = translatingLanguages,
                    selected = selecting && item.bubble.messageId in selectedIds,
                    hiddenForOverlay = overlayMessageId != null && item.bubble.messageId == overlayMessageId,
                )
            }
            val call = item.leftAfterCall
            if (call == null) {
                row()
            } else {
                Column {
                    VoicemailLinkCaption(leftAfterCall = call, isOutgoing = item.bubble.isOutgoing)
                    row()
                }
            }
        }
    }
}

/**
 * The sender name above a series only identifies someone in a GROUP: in a one-to-one
 * conversation the peer is the conversation itself, so iOS never repeats it
 * (`showIdentityBar = !isDirect && …`). Returns the same instance when nothing changes, so
 * the bubble's equality — and the row's skipping — is preserved.
 */
internal fun BubbleContent.inConversation(isGroup: Boolean): BubbleContent =
    if (isGroup || !showSenderName) this else copy(showSenderName = false)

/** The « loading older history » spinner drawn above the oldest loaded message. */
@Composable
internal fun ChatLoadingOlderIndicator(accentColor: Color) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = MeeshySpacing.sm),
        contentAlignment = Alignment.Center,
    ) {
        MeeshyProgressRing(
            progress = null,
            label = null,
            diameter = 20.dp,
            sweeps = true,
            tint = MeeshyProgressRingTint.Solid(accentColor),
            showsPercent = false,
        )
    }
}

/** The « tap to retry » line under an outgoing message whose send failed. */
@Composable
internal fun FailedSendRetryLine(onClick: () -> Unit) {
    Text(
        text = stringResource(R.string.chat_send_failed_retry),
        style = MaterialTheme.typography.labelSmall,
        color = MeeshyPalette.Error,
        textAlign = TextAlign.End,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(
                horizontal = MeeshySpacing.lg,
                vertical = MeeshySpacing.xs,
            ),
    )
}

/**
 * The reply-count pill under a message that has quoted replies (parity with iOS's
 * reply-count affordance). Accent-tinted, aligned to the message's own side, and
 * tappable — tapping jumps to the earliest reply in the thread (no dead end). The
 * "which messages have a thread / how many / which reply anchors it" decision is the
 * pure [ReplyThreads] SSOT; this is only the render.
 */
@Composable
@OptIn(ExperimentalFoundationApi::class)
internal fun ReplyCountPill(
    count: Int,
    isOutgoing: Boolean,
    accentColor: Color,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val openThreadLabel = stringResource(R.string.chat_reply_thread_open)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
        contentAlignment = if (isOutgoing) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            modifier = Modifier
                .clip(RoundedCornerShape(MeeshyRadius.pill))
                .combinedClickable(
                    onClick = onClick,
                    onLongClick = onLongClick,
                    onLongClickLabel = openThreadLabel,
                )
                .background(accentColor.copy(alpha = 0.12f))
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
        ) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.Reply,
                contentDescription = null,
                tint = accentColor,
                modifier = Modifier.size(14.dp),
            )
            Text(
                text = pluralStringResource(R.plurals.chat_reply_count, count, count),
                style = MaterialTheme.typography.labelMedium,
                color = accentColor,
            )
        }
    }
}

/** « Début de la conversation avec <nom> » + le jour du premier message, formaté comme les séparateurs. */
@Composable
private fun ConversationStartListRow(item: ChatListItem.ConversationStart) {
    val today = stringResource(R.string.chat_date_today)
    val yesterday = stringResource(R.string.chat_date_yesterday)
    val dayBeforeYesterday = stringResource(R.string.chat_date_day_before_yesterday)
    val dayLabel = item.firstMessageDayMillis?.let { millis ->
        MessageDayLabel.label(
            dayMillis = millis,
            nowMillis = System.currentTimeMillis(),
            zone = java.time.ZoneId.systemDefault(),
            locale = java.util.Locale.getDefault(),
            today = today,
            yesterday = yesterday,
            dayBeforeYesterday = dayBeforeYesterday,
        )
    }
    FocalConversationStartRow(conversationName = item.conversationName, firstMessageDayLabel = dayLabel)
}
