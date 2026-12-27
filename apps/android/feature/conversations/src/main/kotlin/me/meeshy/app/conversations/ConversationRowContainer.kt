package me.meeshy.app.conversations

import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.ui.call.LocalActiveCallIdentity
import me.meeshy.ui.call.LocalReturnToActiveCall
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.MemberRole
import me.meeshy.sdk.model.conversationlist.ConversationRowMenuCapabilities
import me.meeshy.sdk.model.currentUserRole
import me.meeshy.sdk.model.isMeaningful
import me.meeshy.sdk.model.isLastMessagePreviewTranslated
import me.meeshy.sdk.model.resolvedLastMessagePreview
import me.meeshy.ui.component.ReportsConversationPeeking
import me.meeshy.ui.component.conversationPeekSpoken
import me.meeshy.ui.component.peekerName
import me.meeshy.ui.theme.displayPaletteInTheme
import me.meeshy.sdk.theme.displayTitle
import me.meeshy.ui.component.chrome.conversationEngagementDescription
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.LentilleMetrics
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.hexColor
import me.meeshy.ui.R as UiR

internal const val ROW_TEST_TAG = "conversation-row"
internal const val ROW_SELECTION_BAR_TEST_TAG = "conversation-row-selection-bar"

/**
 * Le conteneur de gestes de la rangée plate: toucher ouvre, appui long ouvre le menu contextuel,
 * sourdine et glisser-déposer modulent opacité et échelle, la sélection (tablette) pose une barre
 * d'accent de 3 dp — jamais un fond. Pour TalkBack c'est UN seul bouton au libellé complet (synchro
 * en attente comprise), qui porte « Rejoindre l'appel » en action personnalisée quand un appel est en cours.
 * Le contenu dessiné vit dans [ConversationFlatRow].
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ConversationRowContainer(
    model: ConversationRowModel,
    actions: ConversationRowActions,
) {
    val conversation = model.conversation
    val prefs = conversation.resolvedPreferences
    val isPinned = prefs?.isPinned == true
    val isMuted = prefs?.isMuted == true
    val currentTags = prefs?.tags.orEmpty()
    val title = conversation.displayTitle(model.currentUserId)
    var menuExpanded by remember { mutableStateOf(false) }
    // Un appui long suivi d'un déplacement lève la rangée : le menu s'efface devant le glisser-déposer.
    LaunchedEffect(model.isDragging) { if (model.isDragging) menuExpanded = false }

    val previewLabels = lastMessagePreviewLabels()
    val draftLine = draftPreview(model.draft, previewLabels)
    val typingLine = typingPreview(model.typingDisplayName, stringResource(R.string.conversations_preview_typing))
    val displayedLanguages = ReaderPrism.displayed(model.currentUserPrefs, ContentKind.MESSAGE, conversation.id)
    val rowPreview = conversationRowPreview(
        call = RowCallLine.of(
            call = conversation.activeCall,
            isLocked = model.isLocked,
            audioName = stringResource(R.string.row_call_live_audio),
            videoName = stringResource(R.string.row_call_live_video),
        ),
        typingLine = typingLine,
        draft = draftLine,
        summary = messageSummaryLine(
            message = conversation.lastMessage,
            currentUserId = model.currentUserId,
            showSender = conversation.type != "direct",
            labels = previewLabels,
            nowMillis = model.nowMillis,
            // Prisme Linguistique: la rangée sert la même traduction que l'aperçu appui long;
            // des préférences absentes (session non hydratée) donnent le prisme vide, donc l'original.
            resolvedContent = conversation.resolvedLastMessagePreview(displayedLanguages),
            isTranslated = conversation.isLastMessagePreviewTranslated(displayedLanguages),
        ),
    )
    val line2 = ConversationRowPrecedence.line2(hasTyping = typingLine != null, hasDraft = draftLine != null)
    val capabilities = remember(conversation, model.currentUserPrefs) {
        ConversationRowMenuCapabilities.make(conversation, model.currentUserPrefs)
    }
    val avatarGestures = rememberRowAvatarGestures(model, actions, capabilities)
    MoodImpressionOnAppearance(conversation.id, model.moodEmoji, actions.onMoodShown)
    val palette = conversation.displayPaletteInTheme()
    val accent = hexColor(palette.primary)
    val secondary = hexColor(palette.secondary)
    val timeLabel = conversationRowRelativeTime(conversation, model.nowMillis)

    val engagement = rememberRowEngagement(conversation)
    val spokenPoints = engagement?.let { conversationEngagementDescription(it) }
    val label = rowAccessibilityLabel(model, title, rowPreview, timeLabel, isPinned, isMuted, spokenPoints)
    val opensHint = stringResource(R.string.conversations_row_opens_conversation)
    val callIdentity = LocalActiveCallIdentity.current
    val joinPresence = remember(callIdentity, conversation.id) { callIdentity.presenceInConversation(conversation.id) }
    val inTheCall = ConversationRowJoinCall.isInTheCall(joinPresence)
    val returnToCall = LocalReturnToActiveCall.current
    val joinCallDescription = stringResource(ConversationRowJoinCall.chipDescription(inTheCall))
    val showsJoin = ConversationRowJoinCall.isVisible(callLine = rowPreview.call, presence = joinPresence)
    val onJoinOrReturn = if (inTheCall) returnToCall else actions.onJoinCall
    val scale by animateFloatAsState(
        targetValue = ConversationRowAppearance.dragScale(model.isDragging),
        animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Morph, LocalReduceMotion.current),
        label = "conversationRowDragScale",
    )

    Box {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(
                    horizontal = LentilleMetrics.Row.marginHorizontal,
                    vertical = ConversationRowMetrics.verticalMargin,
                )
                .graphicsLayer { scaleX = scale; scaleY = scale }
                .alpha(ConversationRowAppearance.rowOpacity(isMuted, model.isDragging))
                .testTag(ROW_TEST_TAG)
                .heightIn(min = ConversationRowMetrics.height(LocalDensity.current.fontScale))
                .clip(RoundedCornerShape(LentilleMetrics.Row.radius))
                .combinedClickable(
                    onClickLabel = opensHint,
                    onClick = actions.onClick,
                    onLongClick = {
                        actions.onLoadPreview()
                        menuExpanded = true
                    },
                )
                // Un seul bouton au libellé complet: les enfants fusionnent, ils ne se lisent pas un à un.
                .semantics(mergeDescendants = true) {
                    contentDescription = label
                    role = Role.Button
                    selected = model.isSelected
                    if (showsJoin) {
                        customActions = listOf(
                            CustomAccessibilityAction(joinCallDescription) {
                                onJoinOrReturn()
                                true
                            },
                        )
                    }
                },
        ) {
            ConversationFlatRow(
                model = model,
                title = title,
                accent = accent,
                secondary = secondary,
                isPinned = isPinned,
                isMuted = isMuted,
                reaction = ConversationRowAppearance.favoriteEmoji(prefs),
                tags = currentTags,
                rowPreview = rowPreview,
                line2 = line2,
                timeLabel = timeLabel,
                onJoinCall = onJoinOrReturn.takeIf { showsJoin },
                joinInTheCall = inTheCall,
                engagement = engagement,
                avatarGestures = avatarGestures,
                onPeekTap = actions.onPeekTap,
            )
            if (model.isSelected) {
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterStart)
                        .padding(vertical = MeeshySpacing.xs)
                        .fillMaxHeight()
                        .width(3.dp)
                        .testTag(ROW_SELECTION_BAR_TEST_TAG)
                        .clip(RoundedCornerShape(1.5.dp))
                        .background(accent),
                )
            }
        }

        if (menuExpanded) {
            // Une conversation verrouillée ne montre rien de son contenu : on ne l'épie pas.
            if (!model.isLocked) ReportsConversationPeeking(conversation.id)
            val peerBlocked = remember { actions.peerBlocked() }
            val readingModes = rememberConversationReadingModes()
            val readingModeEntries = remember(conversation.id) { readingModes?.entries(conversation) }
            val menuModel = ConversationMenuModel.make(
                ConversationMenuInput(
                    capabilities = capabilities,
                    isPinned = isPinned,
                    isMuted = isMuted,
                    mentionsOnly = prefs?.mentionsOnly == true,
                    hasUnread = conversation.unreadCount > 0,
                    hasDraft = model.draft?.isMeaningful == true,
                    isLocked = model.isLocked,
                    isArchived = prefs?.isArchived == true,
                    isPeerBlocked = peerBlocked,
                    isCreator = conversation.currentUserRole(model.currentUserId) == MemberRole.CREATOR,
                    offersReadingModes = readingModeEntries != null,
                    destinations = ConversationMenuDestinations(
                        details = actions.onViewInfo != null,
                        profile = actions.onViewProfile != null,
                        manageMembers = actions.onManageMembers != null,
                        admin = actions.adminReachable,
                    ),
                ),
            )
            ConversationContextMenu(
                expanded = true,
                onDismiss = { menuExpanded = false },
                title = title,
                isPinned = isPinned,
                isMuted = isMuted,
                model = menuModel,
                panelState = ConversationMenuPanelState(
                    currentReaction = prefs?.reaction,
                    categories = model.categories,
                    currentCategoryId = prefs?.categoryId,
                    readingModes = readingModeEntries.orEmpty(),
                ),
                accent = accent,
                previewMessages = model.previewMessages,
                previewUnavailable = model.previewUnavailable,
                previewShowSender = conversation.type != "direct",
                currentUserId = model.currentUserId,
                currentUserPrefs = model.currentUserPrefs,
                previewLabels = previewLabels,
                isLocked = model.isLocked,
                currentTags = currentTags,
                actions = actions,
                onManageMembers = actions.onManageMembers?.let { open -> { open(accent) } },
                onSelectReadingMode = { choice -> readingModes?.choose(conversation, choice) },
            )
        }
    }
}

@Composable
private fun rowAccessibilityLabel(
    model: ConversationRowModel,
    title: String,
    rowPreview: RowPreview,
    timeLabel: String?,
    isPinned: Boolean,
    isMuted: Boolean,
    spokenPoints: String? = model.spokenPoints,
): String {
    val unread = model.conversation.unreadCount
    val spokenPreview = ConversationRowAccessibility.spokenPreview(rowPreview, translated = stringResource(UiR.string.kit_translation_mark_translated))
    return ConversationRowAccessibility.label(
        title = stringResource(R.string.accessibility_conversation_with, title),
        preview = spokenPreview.takeIf { it.isNotBlank() }
            ?.let { stringResource(R.string.accessibility_last_message_preview, it) },
        time = timeLabel,
        unread = if (unread > 0) pluralStringResource(UiR.plurals.unread_badge_description, unread, unread) else null,
        muted = stringResource(R.string.accessibility_muted).takeIf { isMuted },
        pinned = stringResource(R.string.accessibility_pinned).takeIf { isPinned },
        locked = stringResource(R.string.conversations_badge_locked).takeIf { model.isLocked },
        points = spokenPoints,
        pendingSync = stringResource(R.string.row_a11y_pending_sync).takeIf { model.hasPendingSync },
        peeked = conversationPeekSpoken(model.peekers, model.conversation::peekerName),
    )
}
