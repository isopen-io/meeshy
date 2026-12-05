package me.meeshy.app.chat

import androidx.annotation.StringRes
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Mood
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Translate
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.MessageExitTransport
import me.meeshy.sdk.model.MessageMenuEntries
import me.meeshy.sdk.model.PinAction
import me.meeshy.sdk.model.PlainSignalAdmission
import me.meeshy.ui.component.EmojiQuickStrip
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

@Composable
internal fun MessageActionsSheet(
    bubble: BubbleContent,
    sourceFrame: Rect?,
    hero: @Composable () -> Unit,
    canEdit: Boolean,
    canDeleteForEveryone: Boolean,
    pinAction: PinAction,
    ownReactions: Set<String>,
    quickReactions: List<String>,
    accentColor: Color,
    onReact: (String) -> Unit,
    onExpandPicker: () -> Unit,
    onEdit: () -> Unit,
    onDeleteForEveryone: () -> Unit,
    onDeleteForMe: () -> Unit,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onPin: () -> Unit,
    onStar: () -> Unit,
    onToggleOriginal: () -> Unit,
    onExploreLanguages: () -> Unit,
    onReport: () -> Unit,
    onOpenFile: () -> Unit,
    onShareFile: () -> Unit,
    onDismiss: () -> Unit,
    hostedEntries: Set<MessageAction> = emptySet(),
    onViews: () -> Unit = {},
    onHistory: () -> Unit = {},
    onSentiment: () -> Unit = {},
    onMap: () -> Unit = {},
    onSelect: () -> Unit = {},
    onExportCard: () -> Unit = {},
    canWrite: Boolean = true,
    hasThread: Boolean = false,
    conversationIsEndToEnd: Boolean = false,
    onThread: () -> Unit = {},
    onSaveMedia: () -> Unit = {},
    onSharePiece: (attachmentId: String) -> Unit = {},
    onTranscription: () -> Unit = {},
    onReactions: () -> Unit = {},
    /** #13790 — réagir, épingler et supprimer pour tous n'existent que vers une conversation connue claire ; fermé par défaut. */
    signalClearance: ConversationClearance = ConversationClearance.UNKNOWN,
) {
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    var confirmingDelete by remember { mutableStateOf(false) }
    var showAllActions by remember { mutableStateOf(false) }
    val nowMillis = remember(bubble.messageId) { System.currentTimeMillis() }
    val ctx = bubble.actionContext(
        canWrite = canWrite,
        canEdit = canEdit,
        canDeleteForEveryone = canDeleteForEveryone,
        pinAction = pinAction,
        hostedEntries = hostedEntries,
        hasThread = hasThread,
        conversationIsEndToEnd = conversationIsEndToEnd,
        nowMillis = nowMillis,
        signalClearance = signalClearance,
    )
    val entryFacts = bubble.menuEntryFacts(hasThread, conversationIsEndToEnd, nowMillis)
    val shareTitle = stringResource(R.string.chat_action_share)
    val tiers = remember(ctx, bubble.isViewOnce, bubble.isDeleted) {
        MessageActionResolver.split(MessageActionMenu.actions(ctx), contentHidden = bubble.isViewOnce || bubble.isDeleted)
    }
    val shownActions = if (showAllActions) tiers.primary + tiers.more else tiers.primary
    val rows = shownActions.map { action ->
        when (action) {
            MessageAction.Reply -> OverlayRowSpec(
                icon = Icons.AutoMirrored.Filled.Reply,
                label = stringResource(R.string.chat_action_reply),
                onClick = onReply,
            )
            MessageAction.Forward -> OverlayRowSpec(
                icon = Icons.AutoMirrored.Filled.Send,
                label = stringResource(R.string.chat_action_forward),
                onClick = onForward,
            )
            MessageAction.ShowOriginal -> OverlayRowSpec(
                icon = Icons.Filled.Translate,
                label = stringResource(R.string.chat_action_show_original),
                onClick = onToggleOriginal,
            )
            MessageAction.ShowTranslation -> OverlayRowSpec(
                icon = Icons.Filled.Translate,
                label = stringResource(R.string.chat_action_show_translation),
                onClick = onToggleOriginal,
            )
            MessageAction.ExploreLanguages -> OverlayRowSpec(
                icon = Icons.Filled.Language,
                label = stringResource(R.string.chat_action_explore_languages),
                onClick = onExploreLanguages,
            )
            MessageAction.Copy -> OverlayRowSpec(
                icon = Icons.Filled.ContentCopy,
                label = stringResource(R.string.chat_action_copy),
                onClick = {
                    MessageExitTransport.copy(bubble.text, bubble.exitOffer) { clipboard.setText(AnnotatedString(it)) }
                    onDismiss()
                },
            )
            MessageAction.OpenFile -> OverlayRowSpec(
                icon = Icons.Filled.AttachFile,
                label = stringResource(R.string.chat_action_open_file),
                onClick = {
                    onOpenFile()
                    onDismiss()
                },
            )
            MessageAction.ShareFile -> OverlayRowSpec(
                icon = Icons.Filled.Share,
                label = stringResource(R.string.chat_action_share_file),
                onClick = {
                    onShareFile()
                    onDismiss()
                },
            )
            MessageAction.Pin -> OverlayRowSpec(
                icon = Icons.Filled.PushPin,
                label = stringResource(R.string.chat_action_pin),
                onClick = onPin,
            )
            MessageAction.Unpin -> OverlayRowSpec(
                icon = Icons.Filled.PushPin,
                label = stringResource(R.string.chat_action_unpin),
                onClick = onPin,
            )
            MessageAction.Star -> OverlayRowSpec(
                icon = Icons.Filled.BookmarkBorder,
                label = stringResource(R.string.chat_action_star),
                onClick = onStar,
            )
            MessageAction.Unstar -> OverlayRowSpec(
                icon = Icons.Filled.Bookmark,
                label = stringResource(R.string.chat_action_unstar),
                onClick = onStar,
            )
            MessageAction.Edit -> OverlayRowSpec(
                icon = Icons.Filled.Edit,
                label = stringResource(R.string.chat_action_edit),
                onClick = onEdit,
            )
            MessageAction.DeleteForEveryone -> OverlayRowSpec(
                icon = Icons.Filled.Delete,
                label = stringResource(R.string.chat_action_delete_for_everyone),
                destructive = true,
                onClick = { confirmingDelete = true },
            )
            MessageAction.DeleteForMe -> OverlayRowSpec(
                icon = Icons.Filled.Delete,
                label = stringResource(R.string.chat_action_delete_for_me),
                destructive = true,
                onClick = { confirmingDelete = true },
            )
            MessageAction.Views -> OverlayRowSpec(
                icon = Icons.Filled.Visibility,
                label = stringResource(R.string.chat_action_views),
                onClick = { onViews(); onDismiss() },
            )
            MessageAction.History -> OverlayRowSpec(
                icon = Icons.Filled.History,
                label = stringResource(R.string.chat_action_history),
                onClick = { onHistory(); onDismiss() },
            )
            MessageAction.Sentiment -> OverlayRowSpec(
                icon = Icons.Filled.Mood,
                label = stringResource(R.string.chat_action_sentiment),
                onClick = { onSentiment(); onDismiss() },
            )
            MessageAction.Map -> OverlayRowSpec(
                icon = me.meeshy.ui.icons.MeeshyIcons.Map,
                label = stringResource(R.string.chat_action_map),
                onClick = { onMap(); onDismiss() },
            )
            MessageAction.Select -> OverlayRowSpec(
                icon = Icons.Filled.CheckCircle,
                label = stringResource(R.string.chat_action_select),
                onClick = { onSelect(); onDismiss() },
            )
            MessageAction.ExportCard -> OverlayRowSpec(
                icon = Icons.Filled.Image,
                label = stringResource(R.string.chat_action_export_card),
                onClick = { onExportCard(); onDismiss() },
            )
            MessageAction.OpenLink -> OverlayRowSpec(
                icon = MeeshyIcons.OpenExternal,
                label = stringResource(R.string.chat_action_open_link),
                onClick = {
                    entryFacts.link?.let { openChatLink(context, it, accentColor.toArgb()) }
                    onDismiss()
                },
            )
            MessageAction.CopyLink -> OverlayRowSpec(
                icon = MeeshyIcons.Link,
                label = stringResource(R.string.chat_action_copy_link),
                onClick = {
                    entryFacts.link?.let { clipboard.setText(AnnotatedString(it)) }
                    onDismiss()
                },
            )
            MessageAction.Thread -> OverlayRowSpec(
                icon = MeeshyIcons.Forum,
                label = stringResource(R.string.chat_action_thread),
                onClick = { onThread(); onDismiss() },
            )
            MessageAction.Translate -> OverlayRowSpec(
                icon = MeeshyIcons.Globe,
                label = stringResource(R.string.chat_action_translate),
                onClick = onExploreLanguages,
            )
            MessageAction.SaveMedia -> OverlayRowSpec(
                icon = MeeshyIcons.Download,
                label = stringResource(R.string.chat_action_save_media),
                onClick = { onSaveMedia(); onDismiss() },
            )
            MessageAction.Share -> OverlayRowSpec(
                icon = MeeshyIcons.Share,
                label = shareTitle,
                onClick = {
                    when (MessageMenuEntries.shareTarget(entryFacts)) {
                        MessageMenuEntries.ShareTarget.TEXT ->
                            MessageExitTransport.share(bubble.text, bubble.exitOffer) { shareMessageText(context, it, shareTitle) }
                        MessageMenuEntries.ShareTarget.PIECE -> bubble.onlyPieceId?.let(onSharePiece)
                        null -> Unit
                    }
                    onDismiss()
                },
            )
            MessageAction.Transcription -> OverlayRowSpec(
                icon = MeeshyIcons.Waveform,
                label = stringResource(R.string.chat_action_transcription),
                onClick = { onTranscription(); onDismiss() },
            )
            MessageAction.Reactions -> OverlayRowSpec(
                icon = MeeshyIcons.Emoji,
                label = stringResource(R.string.chat_action_reactions),
                onClick = { onReactions(); onDismiss() },
            )
            MessageAction.Report -> OverlayRowSpec(
                icon = Icons.Outlined.Flag,
                label = stringResource(R.string.chat_action_report),
                destructive = true,
                onClick = onReport,
            )
        }
    }
    val offersMore = !showAllActions && tiers.more.isNotEmpty()
    val notices = endToEndMenuNotices(
        serverFeaturesAbsent = MessageMenuEntries.saysServerFeaturesAbsent(entryFacts),
        signalsRefused = PlainSignalAdmission.saysWhy(signalClearance),
    )
    MessageOverlaySurface(
        sourceFrame = sourceFrame,
        isOutgoing = bubble.isOutgoing,
        accentColor = accentColor,
        onDismiss = onDismiss,
        onDragOutcome = { outcome -> if (outcome == MessageOverlayDragOutcome.OpenMore) onExploreLanguages() },
        emojiBar = if (ctx.offersReaction) {
            {
                OverlayEmojiBand(
                    emojis = quickReactions,
                    ownReactions = ownReactions,
                    accentColor = accentColor,
                    onReact = onReact,
                    onExpand = onExpandPicker,
                )
            }
        } else {
            null
        },
        hero = hero,
        menu = {
            // Interactive audio preview for a playable voice/audio attachment, driven by the pure
            // [OverlayMediaTransport]. Mirrors the iOS overlay audio player.
            bubble.audios.firstOrNull { it.isPlayable }?.let { audio ->
                OverlayMediaPreview(
                    audio = audio,
                    isProtected = ChatVoiceQueue.isProtected(bubble, audio),
                    accentColor = accentColor,
                    modifier = Modifier.padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
                )
                HorizontalDivider(color = MeeshyTheme.tokens.backgroundTertiary)
            }
            rows.forEachIndexed { index, row ->
                OverlayActionRow(
                    icon = row.icon,
                    label = row.label,
                    accentColor = accentColor,
                    onClick = row.onClick,
                    destructive = row.destructive,
                    showsDivider = index < rows.lastIndex || offersMore,
                )
            }
            if (offersMore) {
                OverlayActionRow(
                    icon = MeeshyIcons.MoreHorizontal,
                    label = stringResource(R.string.action_more),
                    accentColor = accentColor,
                    onClick = { showAllActions = true },
                    isMore = true,
                    showsDivider = false,
                )
            }
            notices.forEach { EndToEndMenuNotice(it) }
        },
    )
    if (confirmingDelete) {
        MessageDeleteConfirmationDialog(
            scopes = MessageDeleteConfirmation.scopes(MessageActionMenu.actions(ctx)),
            onDeleteForEveryone = onDeleteForEveryone,
            onDeleteForMe = onDeleteForMe,
            onDismiss = { confirmingDelete = false },
        )
    }
}

/**
 * iOS `MessageMoreSheet.endToEndNotice` : la feuille DIT l'absence des services du serveur, elle ne les offre pas — et,
 * propre à cet appareil (#13790), celle des gestes qui voyagent en signal chiffré (réagir, épingler, supprimer pour tous).
 */
@Composable
private fun EndToEndMenuNotice(@StringRes text: Int) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Icon(imageVector = MeeshyIcons.LockFilled, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(16.dp))
        Text(
            text = stringResource(text),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyTheme.tokens.textMuted,
        )
    }
}

/** Une entrée du menu d'appui long, rendue par [OverlayActionRow]. */
private data class OverlayRowSpec(
    val icon: ImageVector,
    val label: String,
    val onClick: () -> Unit,
    val destructive: Boolean = false,
)
