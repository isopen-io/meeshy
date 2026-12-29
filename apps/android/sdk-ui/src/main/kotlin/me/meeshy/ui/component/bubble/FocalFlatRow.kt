package me.meeshy.ui.component.bubble

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.chat.ThreadSettleCurve
import me.meeshy.sdk.model.reading.focal.FocalMetrics
import me.meeshy.sdk.model.reading.focal.FocalOwnStripe
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.accessibility.ProvideSpokenLanguage
import me.meeshy.ui.component.kit.TranslationActionMark
import me.meeshy.ui.component.kit.TranslationMarkFace
import me.meeshy.ui.component.focal.ElectedMetrics
import me.meeshy.ui.component.focal.FocalElectedFrame
import me.meeshy.ui.component.focal.FocalGlassBlock
import me.meeshy.ui.component.focal.FocalIdentityChip
import me.meeshy.sdk.model.reading.focal.LongMessageExcerpt
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.translationTakesOwnLine
import me.meeshy.ui.motion.HeldPresence
import me.meeshy.ui.motion.MeeshyAnimatedVisibility
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.motion.rememberHeldPresence
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.component.focal.FocalAttachmentBlock
import me.meeshy.ui.component.focal.FocalIdentityHeader
import me.meeshy.ui.component.focal.FocalLongMessage
import me.meeshy.ui.component.focal.FocalProtectedContent
import me.meeshy.ui.component.focal.FocalSpecialRowView
import me.meeshy.ui.component.focal.focalSpecialRow
import me.meeshy.sdk.model.reading.focal.FocalSpecialRow
import me.meeshy.ui.component.focal.LocalFlatRowExpansion
import me.meeshy.ui.component.focal.FocalMetaColumn
import me.meeshy.ui.component.focal.FocalQuotedReply
import me.meeshy.ui.component.focal.FocalQuotedReplyView
import me.meeshy.ui.component.focal.FocalRowInput
import me.meeshy.ui.component.focal.FocalStoryCitationQuote
import me.meeshy.ui.sticker.MessageStickerArtwork
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.component.contentcard.ContentLinkCard
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La rangée PLATE du fil — port d'iOS `FocalRow`, rendu des modes Script (et Focal au repos).
 * Aucune bulle : en tête de groupe, l'identité (pastille 22 + nom), puis le contenu au retrait
 * de la colonne du nom (29), texte 15 à interligne 1,42, citations à rail de 2,5 ; à droite une
 * colonne méta de 62 au moins, alignée sur la DERNIÈRE ligne, dont l'heure et les coches ne se
 * lisent que pendant le défilement ([metaAlpha], lu au dessin : aucun relayout, aucune
 * recomposition des rangées quand il change). Une rangée = un nœud d'accessibilité.
 *
 * Le rythme vertical suit la densité que le fil dit ([LocalFlatRowDensity], #25144) : Script se lit dense
 * (2 · 4 · 2 dp), Focal aéré (3 · 8 · 3 dp) — marge de la rangée, air de tête de suite, écart entre deux de ses
 * blocs. La marge basse reste entière que la ligne de drapeaux ferme la rangée ou non, comme sur iOS : Script garde
 * la géométrie d'avant #25144 (#26618). Mes messages portent en plus un liseré à l'accent de la conversation
 * ([FlatRowOwnStripe]).
 */
@Composable
public fun FocalFlatRow(
    content: BubbleContent,
    accentColor: Color,
    modifier: Modifier = Modifier,
    callbacks: BubbleCallbacks = BubbleCallbacks.None,
    audioPlayback: BubbleAudioPlayback? = null,
    mentionDisplayNames: Map<String, String>? = null,
    highlightTerm: String? = null,
    /** Opacité de l'heure et des coches (0 au repos, 1 pendant le défilement et 900 ms après). */
    metaAlpha: () -> Float = { 0f },
    /** L'aperçu de lien du premier lien, sous le texte (même carte que la bulle). */
    bodyAccessory: (@Composable (onColor: Color) -> Unit)? = null,
    /** Focal : la rangée est l'ÉLUE de la scène (cadre, loupe, chips) ; null = rangée Script. */
    focus: FlatRowFocus? = null,
) {
    val renderKind = rememberBubbleRenderKind(
        isDeleted = content.isDeleted,
        expiresAtIso = content.expiresAtIso,
        isViewOnce = content.isViewOnce,
        isViewOnceOpenedByMe = content.isViewOnceOpenedByMe,
        isSystem = content.isSystem,
    )
    val rhythm = FlatRowRhythm.of(LocalFlatRowDensity.current)
    val special = remember(content.isDeleted, content.isSystem, content.callSummary, content.joinNotice, content.text) { content.focalSpecialRow() }
    val bottomLine = remember(content) { FlatBottomLineContent.of(content) }
    EphemeralBurnVisibility(
        visible = !renderKind.isEphemeralExpired,
        isOutgoing = content.isOutgoing,
        seedKey = content.messageId,
        modifier = modifier,
        mortal = content.expiresAtIso != null,
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = if (content.isFirstInGroup && !renderKind.isSystem) rhythm.groupTop else 0.dp)
                // Envoi optimiste : 0,7 tant que le gateway n'a pas accusé (iOS `isOptimistic`). Le liseré est dans ce calque.
                .alpha(if (content.isPending) 0.7f else 1f),
        ) {
            if (FocalOwnStripe.carries(isOutgoing = content.isOutgoing, isSystem = renderKind.isSystem)) {
                FlatRowOwnStripe(accent = accentColor)
            }
            Box(
                modifier = Modifier.padding(
                    start = FlatRowMetrics.paddingHorizontal,
                    top = rhythm.paddingVertical,
                    end = FlatRowMetrics.paddingHorizontal,
                    bottom = rhythm.paddingVertical,
                ),
            ) {
                val reduce = LocalReduceMotion.current
                AnimatedContent(
                    targetState = special to renderKind.surface,
                    transitionSpec = {
                        meeshyContentTransform(reduce, meeshyPopIn(reduce) togetherWith meeshyPopOut(reduce))
                            .using(SizeTransform(clip = false) { _, _ -> MeeshyMotion.springDefault() })
                    },
                    label = "flat-row-kind",
                ) { (shownSpecial, shownKind) ->
                    when {
                        shownSpecial != FocalSpecialRow.None -> FocalSpecialRowView(shownSpecial, content, accentColor, callbacks)
                        shownKind.isBurned -> FlatMutedLine(stringResource(R.string.bubble_burned), callbacks.onLongPress)
                        else -> FlatStandardBody(
                            content = content,
                            accentColor = accentColor,
                            callbacks = callbacks,
                            audioPlayback = audioPlayback,
                            decor = BubbleTextDecor(mentionDisplayNames, highlightTerm, trackedLinks = null),
                            metaAlpha = metaAlpha,
                            bodyAccessory = bodyAccessory,
                            focus = focus,
                            rhythm = rhythm,
                            bottomLine = bottomLine,
                        )
                    }
                }
            }
        }
    }
}

/**
 * Les cotes de la rangée plate (iOS `FocalMetrics.Row` / `Text` / `MetaColumn`), en dp. Les cotes VERTICALES — marge de
 * la rangée, air de tête de suite, retour de la ligne de drapeaux — ne sont plus ici : elles dépendent de la densité
 * (Script dense, Focal aéré), et c'est [FlatRowRhythm] qui les porte (#25144).
 */
internal object FlatRowMetrics {
    val paddingHorizontal = FocalMetrics.Row.PADDING_HORIZONTAL.toFloat().dp
    val indent = FocalMetrics.Row.CONTENT_INDENT.toFloat().dp
    val avatar = FocalMetrics.Avatar.SIZE.toFloat().dp
    val metaWidth = FocalMetrics.MetaColumn.RESERVED_WIDTH.toFloat().dp
    val metaSpacing = FocalMetrics.MetaColumn.SPACING.toFloat().dp
    val quoteRail = FocalMetrics.Quote.RAIL_WIDTH.toFloat().dp
    val mediaRadius = FocalMetrics.Media.RADIUS.toFloat().dp
    val mediaMaxWidth = 300.dp
    val stickerSide = FocalMetrics.Sticker.SIDE.toFloat().dp
    const val TEXT_SIZE_SP = 15f
    val lineHeightSp = (TEXT_SIZE_SP * FocalMetrics.Text.LINE_HEIGHT_RATIO.toFloat())
    const val TIME_SIZE_SP = 10.5f
}

private val FlatTextStyle = TextStyle(
    fontSize = FlatRowMetrics.TEXT_SIZE_SP.sp,
    lineHeight = FlatRowMetrics.lineHeightSp.sp,
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FlatStandardBody(
    content: BubbleContent,
    accentColor: Color,
    callbacks: BubbleCallbacks,
    audioPlayback: BubbleAudioPlayback?,
    decor: BubbleTextDecor,
    metaAlpha: () -> Float,
    bodyAccessory: (@Composable (onColor: Color) -> Unit)?,
    focus: FlatRowFocus?,
    rhythm: FlatRowRhythm,
    bottomLine: FlatBottomLineContent,
) {
    val onLongPress = callbacks.onLongPress
    val focused = focus != null
    // L'élue : seul son CONTENU grossit, depuis son bord haut d'attaque, en rendu seul (iOS
    // `FocalElectedLoupe`, 250 ms ease-out) ; la hauteur de rangée ne change jamais.
    val reduce = LocalReduceMotion.current
    val loupe by animateFloatAsState(
        targetValue = focus?.contentScale ?: 1f,
        animationSpec = ElectedMetrics.electionMotion(reduce),
        label = "focal-loupe",
    )
    var contentRect by remember { mutableStateOf<Rect?>(null) }
    val election = rememberElectionChrome(focus, content.headsGroupIdentity, reduce)
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val namedActions = callbacks.accessibilityActions + rememberTranslationActions(content, callbacks)
    val provenance = rememberSpokenProvenance(content)
    val ink = MeeshyTheme.tokens.textPrimary
    val rowInput = remember(content) { FocalRowInput.of(content) }
    val expansion = LocalFlatRowExpansion.current
    val isLong = remember(content.text, content.isEndToEndSealed) {
        !content.isEndToEndSealed && LongMessageExcerpt.isLong(content.text)
    }
    val expansionLabel = expansion?.takeIf { isLong }?.let {
        stringResource(if (it.isExpanded) R.string.focal_long_message_expanded else R.string.focal_long_message_collapsed)
    }
    val expansionAction = expansion?.takeIf { isLong && !it.isExpanded }?.let {
        CustomAccessibilityAction(stringResource(R.string.message_long_read_more)) { it.onToggle(); true }
    }
    Row(
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(FlatRowMetrics.metaSpacing),
        modifier = Modifier
            .fillMaxWidth()
            // Une SUITE élue descend sous sa chip d'identité, en rendu seul (iOS `focusLift`).
            .offset { IntOffset(0, election.lift().roundToPx()) }
            .let { base ->
                if (onLongPress == null) base
                else base.combinedClickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                    onLongClick = onLongPress,
                )
            }
            .semantics(mergeDescendants = true) {
                listOfNotNull(provenance, expansionLabel).takeIf { it.isNotEmpty() }?.let { stateDescription = it.joinToString(", ") }
                if (namedActions.isNotEmpty() || expansionAction != null) {
                    customActions = namedActions.map { named ->
                        CustomAccessibilityAction(named.label) { named.onAction(); true }
                    } + listOfNotNull(expansionAction)
                }
            },
    ) {
        val column: @Composable () -> Unit = { Box {
        // Les drapeaux d'une suite ne glissent jamais (#25181) : ceux du porteur qui les perd s'effacent à
        // leur place, sans tenir de hauteur, pendant que ceux du nouveau porteur attendent la fin de la pose.
        val rowSettle = LocalThreadRowSettle.current
        val groupTranslation = rememberHeldPresence(bottomLine.translation.takeIf { it != TranslationAction.None }, animateFirstAppearance = rowSettle.arrives)
        val addPresence = rememberAddButtonPresence(bottomLine.showsAdd)
        val keepsBottomLine = bottomLine.isMounted
        val leavesInPlace = !keepsBottomLine && (groupTranslation.isLeaving || addPresence.isLeaving)
        Column(
            verticalArrangement = Arrangement.spacedBy(rhythm.paddingVertical),
        ) {
            FlatBadges(content)
            if (content.headsGroupIdentity) {
                // En focus l'identité passe sur la chip du cadre : l'en-tête garde sa place, s'efface.
                Box(Modifier.graphicsLayer { alpha = election.chromeAlpha() }) {
                    FocalIdentityHeader(input = rowInput, onSenderTap = callbacks.onSenderTap)
                }
            }
            Box(
                modifier = Modifier
                    .padding(start = FlatRowMetrics.indent)
                    .onPlaced { coords ->
                        if (focused) {
                            contentRect = coords.parentLayoutCoordinates?.localBoundingBoxOf(coords, clipBounds = false)
                        }
                    }
                    .graphicsLayer {
                        scaleX = loupe
                        scaleY = loupe
                        transformOrigin = TransformOrigin(if (isRtl) 1f else 0f, 0f)
                    },
            ) {
                val sections: @Composable () -> Unit = {
                    FlatContentSections(content, accentColor, ink, callbacks, audioPlayback, decor, bodyAccessory, rhythm)
                }
                FocalProtectedContent(
                    messageId = content.messageId,
                    spec = content.blurReveal,
                    shape = RoundedCornerShape(MeeshyRadius.md),
                ) { sections() }
            }
            if (content.isOutgoing && content.deliveryStatus == DeliveryStatus.Failed) {
                FlatFailedRetry(failure = BubbleFailure.of(content), onRetry = callbacks.onRetry)
            }
            // La ligne basse ne se monte que si elle porte quelque chose (iOS `mountsBottomLine`) : une ligne
            // réservée à une information invisible serait l'essentiel du blanc entre deux rangées (#21928).
            // En focus, la bande du cadre la remplace, et elle garde sa place.
            if (keepsBottomLine) {
                Box(Modifier.graphicsLayer { alpha = election.chromeAlpha() }) {
                    FlatBottomLine(bottomLine, groupTranslation, addPresence, accentColor, callbacks)
                }
            }
        }
        if (leavesInPlace) {
            Box(
                Modifier
                    .align(Alignment.BottomStart)
                    .leavingInPlace(gap = rhythm.paddingVertical, traveled = rowSettle.traveled)
                    .graphicsLayer { alpha = election.chromeAlpha() },
            ) {
                FlatBottomLine(bottomLine, groupTranslation, addPresence, accentColor, callbacks)
            }
        }
        } }
        val elected = election.frameFocus
        if (elected == null) {
            Box(Modifier.weight(1f)) { column() }
        } else {
            val frameLayer = Modifier.graphicsLayer { alpha = election.frameAlpha() }
            FocalElectedFrame(
                contentScale = elected.contentScale,
                lift = election.lift,
                contentRect = { contentRect },
                card = { Box(frameLayer) { FocalGlassBlock() } },
                identityChip = {
                    Box(frameLayer.offset(x = -ElectedMetrics.chipInset)) {
                        FocalIdentityChip(content, accentColor, callbacks.onSenderTap)
                    }
                },
                strip = { Box(frameLayer) { ElectedStrip(content, elected, accentColor, callbacks) } },
                modifier = Modifier.weight(1f),
                column = column,
            )
        }
        // En focus, la chip de date dit la même chose : la colonne s'efface sans céder sa place.
        FocalMetaColumn(
            input = rowInput,
            metaAlpha = { election.chromeAlpha() * metaAlpha() },
            onShowReadStatus = callbacks.onShowReadStatus,
        )
    }
}

/** Épinglé, généré par IA, transféré, compte à rebours éphémère — au-dessus de l'identité (propriétés du message). */
@Composable
private fun FlatBadges(content: BubbleContent) {
    val badges = FlatBadgeSet(
        pinned = content.pinnedAtIso != null,
        agentGenerated = content.isAgentGenerated,
        forwarded = content.isForwarded,
        ephemeral = content.expiresAtIso != null && !content.isAfterRead,
    )
    val reduce = LocalReduceMotion.current
    MeeshyAnimatedVisibility(
        value = badges.takeIf { it.any },
        enter = meeshyPopIn(reduce) + expandVertically(MeeshyMotion.springDefault()),
        exit = meeshyPopOut(reduce) + shrinkVertically(MeeshyMotion.springDefault()),
        label = "flat-badges",
    ) { shown ->
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            modifier = Modifier.padding(start = FlatRowMetrics.indent),
        ) {
            AnimatedPinBadge(pinned = shown.pinned)
            if (shown.agentGenerated) AgentGeneratedLabel()
            if (shown.forwarded) BubbleForwardBadge(content.forwardAttribution)
            if (shown.ephemeral) EphemeralCountdownBadge(expiresAtIso = content.expiresAtIso)
        }
    }
}

private data class FlatBadgeSet(val pinned: Boolean, val agentGenerated: Boolean, val forwarded: Boolean, val ephemeral: Boolean) {
    val any: Boolean get() = pinned || agentGenerated || forwarded || ephemeral
}

/** Citation, story, médias, fichiers, audio, texte (ou emoji seul), aperçu de lien. */
@Composable
private fun FlatContentSections(
    content: BubbleContent,
    accentColor: Color,
    ink: Color,
    callbacks: BubbleCallbacks,
    audioPlayback: BubbleAudioPlayback?,
    decor: BubbleTextDecor,
    bodyAccessory: (@Composable (onColor: Color) -> Unit)?,
    rhythm: FlatRowRhythm,
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(rhythm.paddingVertical),
        modifier = Modifier.messageEffects(
            effects = content.effects,
            shape = RoundedCornerShape(MeeshyRadius.md),
            appearanceSeed = content.messageId.hashCode().toLong(),
        ),
    ) {
        FlatQuote(content, accentColor, callbacks, decor.mentionDisplayNames)
        content.storyReply?.let { story ->
            if (story.isMood) {
                StoryReplyPreview(story = story, accentColor = accentColor)
            } else {
                FocalStoryCitationQuote(
                    story = story,
                    railColor = accentColor,
                    accentColor = accentColor,
                    onOpen = callbacks.onStoryCitationClick,
                )
            }
        }
        val sticker = content.drawnSticker
        if (sticker != null) {
            // iOS `FocalRow.stickerBlock` : le sticker se dessine, sans carte ni fond, au côté de la rangée.
            MessageStickerArtwork(sticker, side = FlatRowMetrics.stickerSide)
            return@Column
        }
        if (content.hasRenderedAttachments) FocalAttachmentBlock(content, ink, callbacks, audioPlayback, accentColor)
        FlatText(content, accentColor, ink, decor)
        if (!content.isEndToEndSealed) bodyAccessory?.invoke(ink)
    }
}

/** La citation plate : le filet, le nom, le texte cité sur deux lignes, la miniature (iOS `FocalQuotedReplyView`). */
@Composable
private fun FlatQuote(content: BubbleContent, accentColor: Color, callbacks: BubbleCallbacks, mentionDisplayNames: Map<String, String>?) {
    if (content.replyToText == null && !content.replyToDeleted) return
    val mediaLabel = replyMediaLabel(content.replyToMediaKind)
    val deletedLabel = stringResource(R.string.bubble_message_deleted)
    val reply = remember(content.replyToText, content.replyToDeleted, content.replyToSenderName, content.replyToIsMe, content.replyToThumbnailUrl, mediaLabel, deletedLabel) {
        FocalQuotedReply(
            authorName = content.replyToSenderName,
            isMe = content.replyToIsMe,
            isMood = false,
            previewText = content.replyToText?.takeIf { it.isNotBlank() && !content.replyToDeleted }
                ?: if (content.replyToDeleted) deletedLabel else "",
            mediaLabel = mediaLabel,
            thumbnailUrl = content.replyToThumbnailUrl.takeUnless { content.replyToDeleted },
        )
    }
    val jump = callbacks.onReplyPreviewClick.takeIf { content.replyToId != null }
    FocalQuotedReplyView(
        reply = reply,
        accentColor = accentColor,
        mentionDisplayNames = mentionDisplayNames,
        onJump = jump,
        onAuthorTap = callbacks.onQuotedAuthorTap.takeIf { content.replyToAuthor != null },
        onMediaTap = callbacks.onQuotedMediaTap ?: jump,
    )
    // Répondre à un message-carte montre la carte, la réponse dessous (iOS `FocalQuotedReplyView`).
    val card = content.replyToContentLink.takeUnless { content.replyToDeleted }
    val cards = LocalContentLinkCards.current
    if (card != null && cards != null) {
        ContentLinkCard(target = card, cards = cards, modifier = Modifier.fillMaxWidth().padding(top = MeeshySpacing.xs))
    }
}

/** Texte 15 / 1,42, emoji seul agrandi, ou mention de chiffrement ; un message long s'ouvre sur un extrait. */
@Composable
private fun FlatText(content: BubbleContent, accentColor: Color, ink: Color, decor: BubbleTextDecor) {
    if (content.isEndToEndSealed) {
        Text(
            text = stringResource(BubbleEndToEndSeal.label(content.endToEndSeal)),
            style = FlatTextStyle,
            fontStyle = FontStyle.Italic,
            color = MeeshyTheme.tokens.textMuted,
        )
        return
    }
    if (content.text.isBlank()) return
    val emojiFontSize = if (content.replyToText == null) EmojiDetector.fontSizeSp(content.emojiOnlyCount) else null
    if (emojiFontSize != null) {
        Text(text = content.text.trim(), style = largeEmojiTextStyle(emojiFontSize.sp))
        return
    }
    ProvideSpokenLanguage(content.textLanguage) {
        FocalLongMessage(messageId = content.messageId, text = content.text, accentColor = accentColor, inkColor = ink) { shown ->
            RichMessageText(
                text = shown,
                color = ink,
                style = FlatTextStyle,
                linkColor = accentColor,
                highlightColor = MeeshyPalette.Warning.copy(alpha = 0.45f),
                mentionDisplayNames = decor.mentionDisplayNames,
                highlightTerm = decor.highlightTerm,
                trackedLinks = decor.trackedLinks,
            )
        }
    }
}

/** L'envoi échoué : une bande orange compacte sous le contenu, au retrait de colonne (iOS), même machine que la bulle. */
@Composable
private fun FlatFailedRetry(failure: BubbleFailure, onRetry: (() -> Unit)?) {
    val retry = rememberRetryTap(failure, onRetry)
    if (failure.removes) {
        BubbleFailureCaption(failure = failure, color = MeeshyTheme.tokens.textSecondary, modifier = Modifier.padding(start = FlatRowMetrics.indent))
    }
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .padding(start = FlatRowMetrics.indent)
            .then(if (retry.onTap != null) Modifier.pressable() else Modifier)
            .size(width = 72.dp, height = 28.dp)
            .clip(RoundedCornerShape(MeeshyRadius.xs))
            .background(MeeshyPalette.Warning)
            .graphicsLayer { alpha = retry.opacity() }
            .let { base -> retry.onTap?.let { tap -> base.clickable(onClickLabel = retry.label, onClick = tap) } ?: base }
            .retrySemantics(retry),
    ) { RetryGlyph(failure, retry.retrying) }
}

/**
 * Ce que porte la ligne basse (iOS `mountsBottomLine`) : le geste de traduction (sur le dernier
 * message TRADUISIBLE du groupe — un sticker ou un emoji qui ferme la suite ne l'emporte pas, #24663)
 * puis les réactions et le (+) du dernier message
 * reçu. Quand elle ne porte rien, elle ne se monte pas, et ne réserve aucune place.
 */
private class FlatBottomLineContent(
    val content: BubbleContent,
    val translation: TranslationAction,
    val showsAdd: Boolean,
    val mountsReactions: Boolean,
) {
    /** Elle se monte quand elle porte quelque chose : c'est alors elle qui ferme la rangée (la marge basse reste entière, Android ne lit pas `flagLineTuck`). */
    val isMounted: Boolean get() = mountsReactions || translation != TranslationAction.None

    companion object {
        fun of(content: BubbleContent): FlatBottomLineContent {
            val translation = if (content.bearsGroupTranslation) content.suiteMark?.action ?: content.markedTranslation else TranslationAction.None
            val showsAdd = !content.isOutgoing && content.isLastReceivedMessage
            val mountsReactions = content.reactions.isNotEmpty() || showsAdd
            return FlatBottomLineContent(content, translation, showsAdd, mountsReactions)
        }
    }
}

@Composable
private fun FlatBottomLine(
    line: FlatBottomLineContent,
    groupTranslation: HeldPresence<TranslationAction>,
    addPresence: HeldPresence<Unit>,
    accentColor: Color,
    callbacks: BubbleCallbacks,
) {
    val content = line.content
    val showsAdd = line.showsAdd
    val mountsReactions = line.mountsReactions
    val onShowLanguage = callbacks.onShowGroupLanguage ?: callbacks.onShowLanguage
    val mark: @Composable () -> Unit = {
        if (!groupTranslation.isGone && onShowLanguage != null) {
            GroupTranslation(groupTranslation, content, onShowLanguage, callbacks.onTranslateGroup ?: callbacks.onTranslate)
        }
    }
    val reactions: @Composable () -> Unit = {
        if (mountsReactions || !addPresence.isGone) {
            ReactionStrip(
                reactions = content.reactions,
                accent = accentColor,
                showsAddButton = showsAdd,
                onReactionClick = callbacks.onReactionClick,
                onReactionLongPress = callbacks.onReactionLongPress,
                onAddReaction = callbacks.onAddReaction,
                messageId = content.messageId,
                onOpenReactPicker = callbacks.onOpenReactPicker,
                addPresence = addPresence,
            )
        }
    }
    if (translationTakesOwnLine()) {
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs), modifier = Modifier.padding(start = FlatRowMetrics.indent)) {
            mark()
            reactions()
        }
    } else {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
            modifier = Modifier.padding(start = FlatRowMetrics.indent),
        ) {
            mark()
            reactions()
        }
    }
}

/**
 * Le geste de traduction de la suite, qui se TÉLÉPORTE quand son porteur change (#25181) : il s'efface sur les
 * 40 premiers % de la pose et paraît sur les 40 derniers, en fondu seul — aucune taille ne s'anime.
 */
@Composable
private fun GroupTranslation(
    presence: HeldPresence<TranslationAction>,
    content: BubbleContent,
    onShowLanguage: (String?) -> Unit,
    onExplore: (() -> Unit)?,
) {
    val reduce = LocalReduceMotion.current
    AnimatedVisibility(
        visibleState = presence.visibleState,
        enter = meeshyEnter(
            reduce,
            fadeIn(
                tween(
                    durationMillis = ThreadSettleCurve.APPEAR_MILLIS,
                    delayMillis = ThreadSettleCurve.APPEAR_DELAY_MILLIS,
                    easing = LinearEasing,
                ),
            ),
        ),
        exit = meeshyExit(reduce, fadeOut(tween(durationMillis = ThreadSettleCurve.LEAVE_MILLIS, easing = LinearEasing))),
        label = "group-translation",
    ) {
        TranslationActionMark(
            action = presence.value ?: TranslationAction.None,
            onToggle = onShowLanguage,
            tint = MeeshyTheme.tokens.textSecondary,
            onExplore = onExplore,
            listens = content.listensToTranslation,
            face = TranslationMarkFace.Flag(content.originalLanguage),
        )
    }
}

/** Le geste qui part reste où il était : aucune hauteur, et le chemin de la rangée rendu à rebours. */
private fun Modifier.leavingInPlace(gap: Dp, traveled: () -> Float): Modifier =
    this
        .layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            val gapPx = gap.roundToPx()
            layout(placeable.width, 0) { placeable.place(0, gapPx) }
        }
        .graphicsLayer { translationY = traveled() }

/** Message supprimé / vue unique consommée : une ligne italique atténuée au retrait (iOS `FocalDeletedRow`). */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FlatMutedLine(text: String, onLongPress: (() -> Unit)?) {
    Text(
        text = text,
        style = FlatTextStyle,
        fontStyle = FontStyle.Italic,
        color = MeeshyTheme.tokens.textMuted,
        modifier = Modifier
            .padding(start = FlatRowMetrics.indent)
            .let { base ->
                if (onLongPress == null) base
                else base.combinedClickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                    onLongClick = onLongPress,
                )
            },
    )
}
