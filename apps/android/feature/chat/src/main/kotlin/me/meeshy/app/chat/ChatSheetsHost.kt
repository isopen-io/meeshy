package me.meeshy.app.chat

import android.widget.Toast
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import java.time.ZoneId
import java.util.Locale
import me.meeshy.app.chat.appearance.ConversationAppearanceSheet
import me.meeshy.app.chat.appearance.SignatureBackground
import me.meeshy.app.chat.export.CardDiscussion
import me.meeshy.app.chat.export.CardExportSheet
import me.meeshy.app.chat.export.DiscussionCardExportSheet
import me.meeshy.app.chat.fileviewer.FileViewerHost
import me.meeshy.app.chat.fileviewer.FileViewerRequest
import me.meeshy.app.chat.mediahub.ConversationMediaHubSheet
import me.meeshy.app.chat.options.ConversationOptionsExit
import me.meeshy.app.chat.options.rememberConversationOptionsSlots
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.selection.MessageSelectionHost
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ClientStatMessage
import me.meeshy.sdk.model.MessageDeletability
import me.meeshy.sdk.model.MessageEditability
import me.meeshy.sdk.model.MessagePinToggle
import me.meeshy.sdk.model.PlainSignalAdmission
import me.meeshy.sdk.model.contacts.ContactCardResolutionScope
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.ui.component.EmojiFullPicker
import me.meeshy.ui.component.focal.FlatRowExpansion
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered
import me.meeshy.ui.component.focal.LocalFlatRowExpansion
import me.meeshy.ui.component.viewer.GalleryImageSaver
import me.meeshy.ui.component.viewer.isAlreadyInPhone
import me.meeshy.ui.component.viewer.MeeshyImageViewer
import me.meeshy.sdk.model.e2ee.ConversationEncryptionRegime
import me.meeshy.sdk.model.e2ee.ConversationSecurityRow
import me.meeshy.ui.component.bubble.LocalBubbleFileTransfers
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.format.RelativeTimeFormat
import me.meeshy.ui.format.rememberRelativeTimeStrings
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.component.bubble.BubbleContent

/**
 * Sheets layer: every overlay of the chat screen (image gallery, message actions, file
 * download, conversation sheets, report, language explorer, emoji picker, reactions, pins,
 * effects, reply thread, forward), drawn in the order they were stacked before the split.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatSheetsHost(host: ChatHostContext) {
    val state = host.state
    val actions = host.actions
    val sheets = host.sheets
    val accentColor = host.accentColor
    val bubbleFrames = host.bubbleFrames
    val gallery = state.imageViewer
    val localRoute = rememberLocalDetailRoute()
    var exportMessageId by rememberSaveable { mutableStateOf<String?>(null) }
    var discussionEndingAt by rememberSaveable { mutableStateOf<String?>(null) }
    sheets.exportCardRequest?.let { requested ->
        LaunchedEffect(requested) {
            exportMessageId = requested
            sheets.exportCardRequest = null
        }
    }
    if (gallery != null) {
        val relativeStrings = rememberRelativeTimeStrings()
        val galleryNow = remember(gallery) { System.currentTimeMillis() }
        val galleryZone = ZoneId.systemDefault()
        val galleryLocale = Locale.getDefault()
        val galleryTimestamps = remember(gallery, relativeStrings) {
            gallery.createdAtIsos.map { iso ->
                iso?.let { isoToEpochMillisOrNull(it) }?.let { millis ->
                    RelativeTimeFormat.short(
                        epochMillis = millis,
                        referenceMillis = galleryNow,
                        zone = galleryZone,
                        locale = galleryLocale,
                        strings = relativeStrings,
                    )
                }
            }
        }
        val galleryContext = LocalContext.current
        val savedMessage = stringResource(R.string.image_saved_to_gallery)
        val saveFailedMessage = stringResource(R.string.image_save_failed)
        val galleryActions = rememberChatGalleryActions(
            gallery = gallery,
            actions = actions,
            state = state,
            clearance = LocalChatSignalClearance.current,
            closure = host.composerClosure,
            openCard = sheets.openExportCard,
        )
        MeeshyImageViewer(
            imageUrls = gallery.imageUrls,
            initialIndex = gallery.startIndex,
            onDismiss = actions.dismissImageViewer,
            captions = gallery.captions,
            authors = gallery.senderNames,
            authorIdentities = gallery.authorIdentities,
            timestamps = galleryTimestamps,
            thumbnailUrls = gallery.thumbnailUrls,
            altTexts = gallery.altTexts,
            exportable = gallery.exportable,
            secure = gallery.shieldsCapture,
            actions = galleryActions,
            onImageSaved = { result ->
                if (result.isAlreadyInPhone) return@MeeshyImageViewer
                val message = if (result.isSuccess) savedMessage else saveFailedMessage
                Toast.makeText(galleryContext, message, Toast.LENGTH_SHORT).show()
            },
        )
    }

    val signalClearance = LocalChatSignalClearance.current
    val polls = LocalChatPolls.current
    val actionTarget = state.actionMessageId?.let { id ->
        state.messages.firstOrNull { it.messageId == id }
    }
    val saveMessageMedia = rememberSaveMessageMedia()
    val kernelKeep = LocalKernelKeep.current
    val kernelOffered = kernelKeepOffered()
    if (actionTarget != null) {
        val nowMillis = System.currentTimeMillis()
        val createdAtMillis = isoToEpochMillisOrNull(actionTarget.createdAtIso)
        val fileTransfers = remember(state.fileDownload, host.downloadedFileIds) {
            bubbleFileTransfersOf(state.fileDownload, host.downloadedFileIds)
        }
        val heroExpansion = remember(actionTarget.messageId) {
            FlatRowExpansion(isExpanded = actionTarget.messageId in host.expandedLongMessages) {}
        }
        MessageActionsSheet(
            bubble = actionTarget,
            sourceFrame = bubbleFrames[actionTarget.messageId],
            hero = {
                CompositionLocalProvider(
                    LocalBubbleFileTransfers provides fileTransfers,
                    LocalFlatRowExpansion provides heroExpansion,
                ) {
                    MessageOverlayHeroBubble(content = actionTarget, accentColor = accentColor)
                }
            },
            canEdit = !state.isEndToEnd && MessageEditability.canEdit(
                isOwn = actionTarget.isOutgoing,
                createdAtMillis = createdAtMillis,
                nowMillis = nowMillis,
            ),
            canDeleteForEveryone = MessageDeletability.canDeleteForEveryone(
                isOwn = actionTarget.isOutgoing,
                createdAtMillis = createdAtMillis,
                nowMillis = nowMillis,
            ),
            pinAction = MessagePinToggle.resolve(
                isDeleted = actionTarget.isDeleted,
                pinnedAtIso = actionTarget.pinnedAtIso,
            ),
            ownReactions = state.ownReactions[actionTarget.messageId] ?: emptySet(),
            quickReactions = state.quickReactions,
            accentColor = accentColor,
            onReact = { emoji -> actions.toggleReaction(actionTarget.messageId, emoji) },
            onExpandPicker = { actions.openEmojiPicker(actionTarget.messageId) },
            onEdit = { actions.startEdit(actionTarget.messageId) },
            onDeleteForEveryone = { actions.deleteForEveryone(actionTarget.messageId) },
            onDeleteForMe = { actions.deleteForMe(actionTarget.messageId) },
            onReply = { actions.startReply(actionTarget.messageId) },
            onForward = { actions.openForward(actionTarget.messageId) },
            onPin = { actions.togglePin(actionTarget.messageId) },
            onStar = { actions.toggleStar(actionTarget.messageId) },
            onToggleOriginal = { actions.toggleShowOriginal(actionTarget.messageId) },
            onExploreLanguages = { actions.openLanguageExplorer(actionTarget.messageId) },
            onReport = { actions.openReport(actionTarget.messageId) },
            onOpenFile = { actions.onFileAttachmentOpen(actionTarget.messageId, null) },
            onShareFile = { actions.onFileAttachmentShare(actionTarget.messageId, null) },
            onDismiss = actions.dismissMessageActions,
            hostedEntries = hostedDetailEntries(state.showReadReceipts),
            onViews = { localRoute.open(MessageDetailRoute.Views(actionTarget.messageId)) },
            onHistory = { localRoute.open(MessageDetailRoute.History(actionTarget.messageId)) },
            onSentiment = { localRoute.open(MessageDetailRoute.Sentiment(actionTarget.messageId)) },
            onMap = { localRoute.open(MessageDetailRoute.Map(actionTarget.messageId)) },
            onPollResults = { polls?.openResults(actionTarget.messageId) },
            onExportCard = { exportMessageId = actionTarget.messageId },
            onSelect = {
                // Un lecteur sans interface de sélection (Résumé, Rivière) rend la main au Script.
                host.readingMode?.let { reading ->
                    MessageSelectionHost.landing(reading.state.mode)?.let { landing ->
                        reading.select(landing)
                        actions.scrollToMessage(actionTarget.messageId)
                    }
                }
                actions.beginSelection(actionTarget.messageId)
            },
            canWrite = state.viewerMayWrite,
            hasThread = ReplyThreads.of(state.messages.map { ReplyLink(it.messageId, it.replyToId, it.isDeleted) })
                .threadFor(actionTarget.messageId) != null,
            conversationIsEndToEnd = state.isEndToEnd,
            onThread = { actions.openReplyThread(actionTarget.messageId) },
            onSaveMedia = { saveMessageMedia(actionTarget) },
            offersKernel = kernelOffered,
            onKeepInKernel = { actionTarget.onlyKernelKeepRequest(state.isEndToEnd)?.let { kernelKeep.keep(listOf(it)) } },
            onSharePiece = { pieceId -> actions.onFileAttachmentShare(actionTarget.messageId, pieceId) },
            onTranscription = { localRoute.open(MessageDetailRoute.Transcription(actionTarget.messageId)) },
            onReactions = { actions.openReactionDetails(actionTarget.messageId) },
            signalClearance = signalClearance,
        )
    }

    PollResultsSheetHost(polls, accentColor)

    exportMessageId?.let { id ->
        val target = state.messages.firstOrNull { it.messageId == id }
        if (target == null) {
            // Le message a quitté le fil : l'atelier ne se rouvrira pas sur lui plus tard.
            LaunchedEffect(id) { exportMessageId = null }
        } else {
            CardExportSheet(bubble = target, conversationTitle = state.conversationTitle, encrypted = state.isEndToEnd, onDismiss = { exportMessageId = null })
        }
    }
    discussionEndingAt?.let { id ->
        DiscussionCardExportSheet(state.messages, endingAt = id, conversationTitle = state.conversationTitle, encrypted = state.isEndToEnd, onDismiss = { discussionEndingAt = null })
    }

    var fileViewer by remember { mutableStateOf<FileViewerRequest?>(null) }
    var hubContactSeeds by remember { mutableStateOf(emptyMap<String, ContactCardResolutionScope>()) }
    val openHubFile: (ApiMessage, ApiMessageAttachment) -> Unit = { carrier, attachment ->
        hubContactSeeds = hubContactSeeds + (attachment.id to hubContactSeed(carrier, attachment))
        actions.onHubFileOpen(carrier.id, attachment)
    }
    val contactGate = LocalChatContactCardScope.current
    FileViewerHost(fileViewer, accentColor, host.navigation.onOpenConversation) { fileViewer = null }
    FileAttachmentDownloadOverlay(
        download = state.fileDownload,
        onOpenInApp = { fileViewer = it.copy(contactScope = state.messages.contactScopeOf(it.attachmentId, contactGate, hubContactSeeds)).guardedBy(state.messages) },
        onDismiss = actions.dismissFileDownload,
        onRetry = { actions.retryFileDownload() },
    )

    if (sheets.info) {
        // Chaque entrée referme la fiche puis ouvre sa feuille : une seule feuille à la fois.
        fun openFrom(open: () -> Unit): () -> Unit = { sheets.info = false; open() }
        val encryptionRegime = if (state.isEndToEnd) {
            ConversationEncryptionRegime.END_TO_END
        } else {
            ConversationEncryptionRegime.of(state.encryptionMode)
        }
        val entries = buildList {
            add(
                ConversationInfoEntry(
                    icon = encryptionRegime.icon(),
                    label = stringResource(R.string.encryption_detail_title),
                    subtitle = stringResource(encryptionRegime.summaryRes()),
                    onClick = openFrom { sheets.encryption = true },
                ),
            )
            if (ConversationSecurityRow.safetyNumberPeer(state.isKnownDirect, encryptionRegime, state.directPeerUserId) != null) {
                add(
                    ConversationInfoEntry(
                        icon = MeeshyIcons.LockFilled,
                        label = stringResource(R.string.encryption_safety_number_title),
                        subtitle = stringResource(R.string.encryption_safety_number_subtitle),
                        onClick = openFrom { sheets.securityVerification = true },
                    ),
                )
            }
            // Moderator+ viewers of a group get the conversation-settings sheet (write-role /
            // announcement / slow-mode); the share link is the « Partager » button of the Options.
            if (host.capabilities?.rename == true) {
                add(ConversationInfoEntry(MeeshyIcons.Tune, stringResource(R.string.conversation_settings_title), openFrom { sheets.settings = true }))
            }
        }
        val infoTitle = state.conversationTitle ?: stringResource(R.string.chat_conversation_info_title)
        // L'onglet Options d'iOS (#13777) : une conversation quittée ou supprimée referme aussi le fil.
        val options = rememberConversationOptionsSlots(
            conversationId = state.conversationId,
            peerUserId = state.directPeerUserId.takeUnless { state.isGroup },
            title = infoTitle,
            accentColor = accentColor,
            onOpenAppearance = openFrom { sheets.appearance = true },
            onShare = openFrom(host.navigation.onCreateShareLink),
            onExit = { exit ->
                sheets.info = false
                if (exit != ConversationOptionsExit.BLOCKED) host.navigation.onBack()
            },
        )
        // Les onglets d'iOS (#13785) : Membres, Médias, Stats (le tableau de bord unifié, analyse comprise), Options.
        val tabs = conversationInfoTabSlots(
            conversationId = state.conversationId,
            accentColor = accentColor,
            isEndToEnd = state.isEndToEnd,
            conversationTitle = state.conversationTitle,
            clientMessages = rememberClientStatMessages(state.messages),
            onGoToMessage = { messageId ->
                sheets.info = false
                actions.scrollToMessage(messageId)
            },
            onOpenFile = openHubFile,
            options = options,
        )
        val infoViewModel: ConversationInfoViewModel = hiltViewModel(key = "conversation-info")
        LaunchedEffect(state.conversationId) { if (state.conversationId.isNotBlank()) infoViewModel.start(state.conversationId) }
        val hero by infoViewModel.hero.collectAsStateWithLifecycle()
        ConversationInfoSheet(
            hero = hero,
            title = infoTitle,
            subtitle = if (state.isGroup && state.memberCount > 0) {
                pluralStringResource(R.plurals.chat_header_members, state.memberCount, state.memberCount)
            } else {
                null
            },
            avatarUrl = host.header.avatarUrl,
            accentColor = accentColor,
            peerUserId = state.directPeerUserId.takeUnless { state.isGroup },
            conversationId = state.conversationId,
            entries = entries,
            tabs = tabs,
            onDismiss = { sheets.info = false },
            pinnedPreview = ConversationInfoPinnedPreview.of(state.pinnedMessages),
            onOpenPinned = openFrom(actions.openPinnedSheet),
            headerActions = options.header,
        )
    }

    if (sheets.encryption) {
        ConversationEncryptionSheet(
            conversationId = state.conversationId,
            isDirect = state.isKnownDirect,
            accentColor = accentColor,
            onDismiss = { sheets.encryption = false },
            peerUserId = state.directPeerUserId,
            peerName = state.conversationTitle,
        )
    }

    val safetyNumberPeer = state.directPeerUserId?.takeIf { state.isKnownDirect && state.isEndToEnd }
    if (sheets.securityVerification && safetyNumberPeer != null) {
        SecurityVerificationSheet(
            peerUserId = safetyNumberPeer,
            conversationName = state.conversationTitle ?: stringResource(R.string.chat_conversation_info_title),
            onDismiss = { sheets.securityVerification = false },
        )
    }

    if (sheets.settings) {
        ConversationSettingsSheet(
            conversationId = state.conversationId,
            accentColor = accentColor,
            onDismiss = { sheets.settings = false },
        )
    }

    if (sheets.members) {
        ConversationMembersSheet(
            conversationId = state.conversationId,
            accentColor = accentColor,
            onDismiss = { sheets.members = false },
            onOpenConversation = host.navigation.onOpenConversation,
        )
    }

    if (sheets.stats) {
        ConversationStatsSheet(
            conversationId = state.conversationId,
            accentColor = accentColor,
            clientMessages = rememberClientStatMessages(state.messages),
            onDismiss = { sheets.stats = false },
        )
    }

    if (sheets.appearance) {
        ConversationAppearanceSheet(
            conversationId = state.conversationId,
            computedAccentHex = state.accentColorHex,
            onDismiss = { sheets.appearance = false },
            readingMode = host.readingMode,
            signatureOf = { accentHex -> SignatureBackground.of(state.isGroup, state.encryptionMode, state.memberCount, emptyList(), accentHex) },
        )
    }

    if (sheets.media) {
        ConversationMediaHubSheet(
            conversationId = state.conversationId,
            accentColor = accentColor,
            isEndToEnd = state.isEndToEnd,
            conversationTitle = state.conversationTitle,
            onGoToMessage = { messageId ->
                sheets.media = false
                actions.scrollToMessage(messageId)
            },
            onOpenFile = openHubFile,
            onDismiss = { sheets.media = false },
        )
    }

    val detailRoute = MessageDetailRoutes.fromChatState(
        reportMessageId = state.reportForm?.messageId,
        languagesMessageId = state.explorerMessageId.takeIf { state.languageExplorer != null },
        reactionsMessageId = state.reactionDetails?.messageId,
    ) ?: localRoute.current
    MessageDetailHost(
        route = detailRoute,
        onDismiss = { route ->
            when (route) {
                is MessageDetailRoute.Report -> actions.dismissReport()
                is MessageDetailRoute.Languages -> actions.dismissLanguageExplorer()
                is MessageDetailRoute.Reactions -> actions.closeReactionDetails()
                else -> localRoute.close(route)
            }
        },
        extra = { route ->
            val target = state.messages.firstOrNull { it.messageId == route.messageId }
            if (target != null) {
                val sheetModifier = Modifier.navigationBarsPadding()
                when (route) {
                    is MessageDetailRoute.Views -> MessageViewsSheet(target, state.conversationId, accentColor, sheetModifier)
                    is MessageDetailRoute.History -> MessageHistorySheet(target, accentColor, sheetModifier)
                    is MessageDetailRoute.Sentiment -> MessageSentimentSheet(target, accentColor, sheetModifier)
                    is MessageDetailRoute.Map -> MessageMapSheet(target, state.accentColorHex, sheetModifier)
                    is MessageDetailRoute.Transcription ->
                        MessageTranscriptionSheet(
                            messageId = route.messageId,
                            attachments = actions.attachmentsOf(route.messageId),
                            isProtected = actions.transcriptionPlaybackProtected(route.messageId),
                            isEndToEnd = state.isEndToEnd,
                            accentColor = accentColor,
                            modifier = sheetModifier,
                        )
                    else -> Unit
                }
            }
        },
        reactions = {
            state.reactionDetails?.let { details ->
                ReactionDetailsSheet(
                    details = details,
                    accentColor = accentColor,
                    onSelectTab = actions.selectReactionTab,
                    // #13790 — la fiche « qui a réagi » se lit partout ; elle ne fait réagir que vers une conversation connue claire.
                    onReact = { emoji: String -> actions.addReactionFromDetails(details.messageId, emoji) }
                        .takeIf { PlainSignalAdmission.offers(signalClearance) },
                    onOpenFullPicker = { actions.openEmojiPicker(details.messageId) }.takeIf { PlainSignalAdmission.offers(signalClearance) },
                    modifier = Modifier.navigationBarsPadding(),
                )
            }
        },
        languages = { route ->
            state.languageExplorer?.let { explorer ->
                val voiceBubble = state.messages.firstOrNull { it.messageId == route.messageId }
                val audioInput = remember(voiceBubble, explorer, state.encryptionMode, state.isEndToEnd) {
                    voiceBubble?.let {
                        AudioTranslationInputs.of(
                            bubble = it,
                            attachments = actions.attachmentsOf(route.messageId),
                            explorerLanguages = explorer.rows.map { row -> row.code },
                            conversationEncryptionMode = state.encryptionMode,
                            conversationShownSealed = state.isEndToEnd,
                        )
                    }
                }
                var audioSheetOpen by rememberSaveable(route.messageId) { mutableStateOf(false) }
                MessageLanguageExplorerSheet(
                    explorer = explorer,
                    accentColor = accentColor,
                    onSelectLanguage = { code -> actions.onExplorerRowTap(route.messageId, code) },
                    onRetranslate = { code -> actions.onExplorerRetranslate(route.messageId, code) },
                    onDismiss = actions.dismissLanguageExplorer,
                    onTranslateAudio = audioInput?.let { { audioSheetOpen = true } },
                )
                if (audioSheetOpen && audioInput != null) {
                    AudioTranslationSheet(
                        input = audioInput,
                        accentColor = accentColor,
                        onPlayTrack = actions.onAudioLanguage,
                        onOpenConsent = {
                            audioSheetOpen = false
                            actions.dismissLanguageExplorer()
                            host.voiceConsent.openSettings()
                        },
                        onDismiss = { audioSheetOpen = false },
                    )
                }
            }
        },
        report = {
            state.reportForm?.let { form ->
                ReportMessageSheet(
                    form = form,
                    accentColor = accentColor,
                    onSelectReason = actions.selectReportReason,
                    onDetailsChange = actions.onReportDetailsChange,
                    onSubmit = actions.submitReport,
                    onConfirmSubmit = actions.confirmReportSubmit,
                    onCancelConfirm = actions.cancelReportConfirmation,
                    onDismiss = actions.dismissReport,
                )
            }
        },
    )

    val pickerMessageId = state.emojiPickerMessageId
    if (pickerMessageId != null) {
        ChatReactionPickerDialog(
            accentColor = accentColor,
            onReact = { emoji -> actions.toggleReaction(pickerMessageId, emoji) },
            onDismiss = actions.dismissEmojiPicker,
        )
    }

    if (state.isPinnedSheetOpen) {
        ModalBottomSheet(
            onDismissRequest = actions.closePinnedSheet,
            containerColor = MeeshyTheme.tokens.backgroundPrimary,
        ) {
            PinnedMessagesSheet(
                pins = state.pinnedMessages,
                accentColor = accentColor,
                onTap = actions.onPinnedMessageTap,
                modifier = Modifier.navigationBarsPadding(),
            )
        }
    }

    val replyThread = state.replyThreadOverlay
    if (replyThread != null) {
        ReplyThreadHost(state, replyThread.parentId, accentColor, actions.closeReplyThread)
    }

    val forward = state.forward
    if (forward != null) {
        val keepRequest = remember(kernelOffered, forward, state.messages, state.isEndToEnd) {
            if (kernelOffered) forward.kernelKeepRequest(state.messages, state.isEndToEnd, System.currentTimeMillis()) else null
        }
        val discussionEnd = remember(forward, state.messages) { CardDiscussion.offeredEnd(forward, state.messages, System.currentTimeMillis()) }
        ModalBottomSheet(
            onDismissRequest = actions.closeForward,
            containerColor = MeeshyTheme.tokens.backgroundPrimary,
        ) {
            ShareSheet(
                forward = forward,
                accentColor = accentColor,
                actions = ShareSheetActions(
                    onQueryChange = actions.onForwardQueryChange,
                    onToggle = { recipient -> recipient.conversationId?.let(actions.toggleForwardRecipient) },
                    onCaptionChange = actions.onForwardCaptionChange,
                    onDurationChange = actions.onForwardDurationChange,
                    onSend = actions.sendForward,
                    onDismiss = actions.closeForward,
                    onImageDiscussion = discussionEnd?.let { id -> { actions.closeForward(); discussionEndingAt = id } },
                    onKeepInKernel = keepRequest?.let { request -> { actions.closeForward(); kernelKeep.keep(listOf(request)) } },
                ),
                modifier = Modifier.navigationBarsPadding(),
            )
        }
    }
}

/** Detail/selection entries the chat host can serve today; each joins once its fiche renderer exists. */
private val HOSTED_DETAIL_ENTRIES: Set<MessageAction> =
    setOf(
        MessageAction.Views, MessageAction.History, MessageAction.Sentiment, MessageAction.Map, MessageAction.PollResults,
        MessageAction.Select,
        MessageAction.ExportCard, MessageAction.OpenLink, MessageAction.CopyLink, MessageAction.Thread, MessageAction.Translate,
        MessageAction.Share, MessageAction.Transcription, MessageAction.Reactions, MessageAction.KeepInKernel,
    )

/**
 * Réciprocité des accusés, comme `MessageActionResolver` iOS : qui a coupé ses accusés de lecture
 * ne voit pas qui a lu — l'entrée « Vu par » disparaît du menu.
 */
internal fun hostedDetailEntries(
    showReadReceipts: Boolean,
    gallerySaveSupported: Boolean = GalleryImageSaver.isSupported,
): Set<MessageAction> {
    val served = if (gallerySaveSupported) HOSTED_DETAIL_ENTRIES + MessageAction.SaveMedia else HOSTED_DETAIL_ENTRIES
    return if (showReadReceipts) served else served - MessageAction.Views
}

/** Les messages chargés, projetés pour les statistiques locales (la feuille Stats et l'onglet Stats de la fiche). */
@Composable
private fun rememberClientStatMessages(messages: List<BubbleContent>): List<ClientStatMessage> {
    val zone = remember { ZoneId.systemDefault() }
    return remember(messages) { messages.filterNot { it.isDeleted }.map { it.toClientStatMessage(zone) } }
}
