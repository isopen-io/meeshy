package me.meeshy.app.chat

import android.widget.Toast
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.runtime.remember
import me.meeshy.feature.chat.R
import me.meeshy.app.chat.suggestedreplies.SuggestedRepliesRowHost
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.composer.ComposeLanguageQuestionSheet
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.model.composer.ComposerToolbarLaw
import me.meeshy.sdk.model.composer.ComposerTrayPresenter
import me.meeshy.sdk.model.composer.PendingPlace
import me.meeshy.ui.component.composer.LocalComposerStickerReferenceSend

/**
 * Bottom bar layer. The multi-selection bar (#13294) REPLACES the composer while the mode is open
 * — it rises from the bottom edge as the composer leaves (iOS `ConversationComposerDock`).
 */
@Composable
internal fun ChatBottomBarHost(host: ChatHostContext) {
    val reduceMotion = LocalReduceMotion.current
    AnimatedContent(
        targetState = host.selection.isActive,
        transitionSpec = {
            meeshyContentTransform(
                reduceMotion,
                (slideInVertically(MeeshyMotion.springDefault()) { it / 2 } + fadeIn(MeeshyMotion.springDefault())) togetherWith
                    (slideOutVertically(MeeshyMotion.springDefault()) { it / 2 } + fadeOut(MeeshyMotion.springDefault())),
            )
        },
        label = "composer-or-selection",
    ) { selecting ->
        if (selecting) return@AnimatedContent ChatSelectionBar(host)
        val sendReference = host.actions.sendStickerReference
            .takeIf { StickerReferenceAdmission.admits(LocalChatSignalClearance.current, host.state.isEndToEnd) }
        CompositionLocalProvider(LocalComposerStickerReferenceSend provides sendReference) { ChatComposerDock(host) }
    }
}

/** The selection bar, wired to the law of the actions menu and to the batch intents of the host. */
@Composable
private fun ChatSelectionBar(host: ChatHostContext) {
    val state = host.state
    val actions = host.actions
    val clipboard = LocalClipboardManager.current
    val haptics = rememberMeeshyHaptics()
    val canWrite = state.viewerMayWrite
    val ids = host.selection.ids
    val selected = remember(state.messages, ids) { state.messages.filter { it.messageId in ids } }
    val now = System.currentTimeMillis()
    val signalClearance = LocalChatSignalClearance.current
    val offer = remember(selected, canWrite, signalClearance) { SelectionOffer.of(selected, canWrite, now, signalClearance) }
    var confirmingDelete by remember { mutableStateOf(false) }
    SelectionBar(
        count = selected.size,
        offer = offer,
        accentColor = host.accentColor,
        onCancel = actions.endSelection,
        onDelete = { confirmingDelete = true },
        onCopy = {
            clipboard.setText(AnnotatedString(SelectionOffer.copyText(selected, canWrite, now)))
            haptics.success()
            actions.endSelection()
        },
        onStar = {
            actions.toggleStars(SelectionOffer.starTargets(selected, canWrite, now).map { it.messageId })
            haptics.light()
            actions.endSelection()
        },
        onForward = {
            actions.forwardSelection(SelectionOffer.idsOffering(MessageAction.Forward, selected, canWrite, now))
            actions.endSelection()
        },
    )
    if (confirmingDelete) {
        val scopes = buildList {
            if (offer.deleteForEveryone) add(MessageAction.DeleteForEveryone)
            if (offer.deleteForMe) add(MessageAction.DeleteForMe)
        }
        MessageDeleteConfirmationDialog(
            scopes = scopes,
            title = if (selected.size > 1) {
                pluralStringResource(R.plurals.chat_delete_confirm_title_many, selected.size, selected.size)
            } else {
                stringResource(R.string.chat_delete_confirm_title)
            },
            onDeleteForEveryone = {
                actions.deleteSelectionForEveryone(SelectionOffer.idsOffering(MessageAction.DeleteForEveryone, selected, canWrite, now, signalClearance))
                haptics.success()
                actions.endSelection()
            },
            onDeleteForMe = {
                actions.deleteSelectionForMe(SelectionOffer.idsOffering(MessageAction.DeleteForMe, selected, canWrite, now))
                haptics.success()
                actions.endSelection()
            },
            onDismiss = { confirmingDelete = false },
        )
    }
}

/** The @mention suggestions strip over the composer, whose glass plate carries the pending attachments. */
@Composable
private fun ChatComposerDock(host: ChatHostContext) {
    val state = host.state
    val composerText by host.composerText.collectAsStateWithLifecycle()
    val pending = host.pending
    val actions = host.actions
    val accentColor = host.accentColor
    val replyBanner = state.replyingToMessageId?.let { id ->
        ComposerReplyBanner.of(state.messages.firstOrNull { it.messageId == id })
    }
    val editingOriginalText = state.editingMessageId?.let { id ->
        state.messages.firstOrNull { it.messageId == id }?.let { it.originalText ?: it.text }
    }
    val context = LocalContext.current
    LaunchedEffect(actions.trayNotices) {
        actions.trayNotices.collect { notice -> Toast.makeText(context, notice, Toast.LENGTH_LONG).show() }
    }
    val editPending = rememberPendingRetouch(actions)
    val voicemailAutoStart by (actions.voicemailAutoStart ?: NO_VOICEMAIL_AUTO_START).collectAsStateWithLifecycle()
    val polls = LocalChatPolls.current
    val pollOffered by (polls?.offered ?: NO_POLL_OFFER).collectAsStateWithLifecycle()
    var composerLaunch by remember { mutableStateOf(actions.takeComposerLaunch()) }
    Column {
        PeerSecurityKeyBannerHost(host.peerSecurityKey, accentColor, onVerify = { host.sheets.securityVerification = true })
        EndToEndPeerWithoutDeviceBannerHost(host.peerWithoutDevice, accentColor)
        MentionSuggestionStrip(
            mention = state.mention,
            accentColor = accentColor,
            onSelect = actions.onMentionSelected,
        )
        SuggestedRepliesRowHost(
            controller = host.suggestedReplies,
            composerEmpty = composerText.text.isEmpty() && pending.isEmpty && state.clipboardContent == null &&
                host.pendingPlace == null && !state.isEditing,
            writable = host.composerClosure == null,
            accentColor = accentColor,
            onInsert = actions.insertSuggestedReply,
        )
        PasteAwareClipboardScope(onPaste = actions.notePastedText) { ChatComposer(
            draft = composerText.text,
            draftRevision = composerText.revision,
            focusTrigger = composerText.focusRequest,
            canSend = composerText.hasText || state.clipboardContent != null || host.pendingPlace != null ||
                (!pending.isEmpty && !pending.hasPreparing),
            hasPendingAttachments = !pending.isEmpty || host.pendingPlace != null,
            placePage = { current, onDone ->
                LocationPickerPage(
                    accent = accentColor,
                    current = current,
                    settingsSheet = host.navigation.locationSettingsSheet,
                    onSelect = { place -> actions.setPendingPlace(place); onDone() },
                )
            },
            pollPage = if (polls != null && pollOffered) { { current, onSent -> PollComposePage(current, polls, accentColor, onSent) } } else null,
            onPickUris = actions.stagePendingUris,
            joinedPieces = rememberJoinedPieces(pending.items, actions),
            onKernelPick = actions.receiveKernelPiece,
            isEditing = state.isEditing,
            affordances = if (host.composerClosure != null) ComposerAffordances.CLOSED else state.composerAffordances,
            closure = host.composerClosure,
            guestAllowance = state.guestAttachmentAllowance,
            conversationTitle = state.conversationTitle.orEmpty(),
            conversationId = state.conversationId,
            slowMode = rememberComposerSlowMode(state),
            isEndToEnd = state.composerClosedForEndToEnd,
            replyBanner = replyBanner,
            editingOriginalText = editingOriginalText,
            onStageVoiceFile = { file -> actions.stageFile(file, "audio/mp4") },
            voiceAutoStart = voicemailAutoStart,
            onVoiceAutoStarted = actions.voicemailAutoStartConsumed,
            autoLaunch = composerLaunch,
            onAutoLaunchConsumed = { composerLaunch = null },
            onStageCapturedUris = actions.stageCapturedUris,
            selfAuthor = actions.selfAuthor(),
            effects = state.pendingEffects,
            onToggleEffect = actions.toggleEffect,
            onSelectEphemeralDuration = actions.selectEphemeralDuration,
            onSelectEphemeralChoice = actions.selectEphemeralChoice,
            quickEmojis = ComposerToolbarLaw.quickEmojis(state.quickReactions),
            offersMentions = true,
            pendingSlot = if (pending.items.isEmpty() && host.pendingPlace == null) null else {
                {
                    ComposerAttachmentTrayView(
                        tray = ComposerTrayPresenter.present(
                            pending.items,
                            host.pendingPlace?.let { PendingPlace(it.latitude, it.longitude, it.name, it.address) },
                        ),
                        accent = accentColor,
                        onRemove = actions.removePendingAttachment,
                        onRemovePlace = actions.clearPendingPlace,
                        onEdit = editPending,
                    )
                }
            },
            foldable = true,
            panelLink = host.chrome.composerPanel,
            pendingAttachmentCount = pending.items.size,
            audioAttached = pending.items.any { it.type == PendingAttachmentType.AUDIO },
            pendingPreparing = pending.hasPreparing,
            clipboardContent = state.clipboardContent,
            languageCode = state.composerLanguageCode,
            accentColor = accentColor,
            onDraftChange = actions.onDraftChange,
            onPickLanguage = actions.onComposerLanguagePicked,
            onSend = actions.send,
            onClearEffects = actions.clearPanelEffects,
            onCancelEdit = actions.cancelEdit,
            onCancelReply = actions.cancelReply,
            onRemoveClipboard = actions.removeClipboardContent,
            onPickFile = actions.pickFile,
            onPickPastedUris = actions.pickPastedUris,
            onTextPasted = actions.notePastedText,
            onSendSticker = actions.sendSticker,
            startsMinimized = actions.composerMinimized?.value ?: false,
            onMinimizedChange = actions.setComposerMinimized,
        ) }
        ComposeLanguageQuestionSheet(state.languageQuestion, actions.answerLanguageQuestion, actions.dismissLanguageQuestion)
    }
}

private val NO_VOICEMAIL_AUTO_START: kotlinx.coroutines.flow.StateFlow<Boolean> = kotlinx.coroutines.flow.MutableStateFlow(false)

private val NO_POLL_OFFER: kotlinx.coroutines.flow.StateFlow<Boolean> = kotlinx.coroutines.flow.MutableStateFlow(false)
