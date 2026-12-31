package me.meeshy.app.chat.river

import me.meeshy.ui.accessibility.ProvideSpokenLanguage
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.accessibility.LocalReduceMotion
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.AnimatedVisibility
import me.meeshy.ui.component.bubble.ExternalOriginMark
import me.meeshy.sdk.model.ForwardAttribution
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import me.meeshy.ui.component.bubble.EphemeralBurnVisibility
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.BubbleStickerSpec
import me.meeshy.sdk.model.StickerBoxLaw
import me.meeshy.sdk.model.profile.ProfileSheetUser
import me.meeshy.sdk.model.reading.focal.FocalMetrics
import me.meeshy.sdk.model.reading.focal.LongMessageExcerpt
import me.meeshy.sdk.model.reading.river.RiverMetrics
import me.meeshy.app.chat.ChatVoicePlayback
import me.meeshy.app.chat.rememberBubbleVoicePlayback
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.bubble.AgentGeneratedLabel
import me.meeshy.ui.component.bubble.BubbleCallbacks
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleEndToEndSeal
import me.meeshy.ui.component.bubble.QuotedMediaIcon
import me.meeshy.ui.component.bubble.ReplyMediaKind
import me.meeshy.ui.component.bubble.replyMediaLabel
import me.meeshy.ui.component.river.RiverAttachmentBlock
import me.meeshy.ui.component.river.RiverEmojiText
import me.meeshy.ui.component.river.RiverQuotedMediaFace
import me.meeshy.ui.component.river.RiverStoryCitation
import me.meeshy.ui.component.bubble.BubbleBlurReveal
import me.meeshy.ui.component.bubble.RichMessageText
import me.meeshy.ui.component.rememberConversationHere
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.sticker.MessageStickerArtwork
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.R as UiR

/**
 * Tout ce qu'une bulle de la Rivière peut déclencher, DIT par l'écran. Un seul objet stable sert
 * toutes les bulles : aucune fermeture par rangée, donc une bulle dont le contenu n'a pas changé
 * saute sa recomposition.
 */
@Immutable
internal class RiverBubbleActions(
    /** Un tap sur la bulle : le curseur s'y pose. */
    val onTap: (messageId: String) -> Unit = {},
    val onLongPress: (messageId: String) -> Unit = {},
    /** La citation mène à sa cible. */
    val onOpenReply: (targetMessageId: String) -> Unit = {},
    val onOpenProfile: (ProfileSheetUser) -> Unit = {},
    val onOpenInThread: (messageId: String) -> Unit = {},
    /** Le toucher sur l'aperçu du média cité : la visionneuse du cité, ou le saut à l'original (une zone n'est jamais morte). */
    val onOpenQuotedMedia: (messageId: String, quotedId: String) -> Unit = { _, _ -> },
    /** La carte d'une story citée ouvre son post. */
    val onOpenStory: (postId: String) -> Unit = {},
    /** Les gestes des pièces d'une bulle : les MÊMES que ceux de la rangée du fil. */
    val attachmentCallbacks: (BubbleContent) -> BubbleCallbacks = { BubbleCallbacks.None },
    /** Le lecteur de vocaux du fil : sans lui, une pièce audio se lit mais ne se joue pas. */
    val audioPlayer: ChatVoicePlayback? = null,
)

private val BubbleTextStyle = TextStyle(fontSize = 15.sp, lineHeight = (15f * FocalMetrics.Text.LINE_HEIGHT_RATIO.toFloat()).sp)

/**
 * Une bulle de la Rivière. [contentWidth] est la largeur utile du couloir (ou celle de TOUTES les
 * colonnes, pour un avis système pleine largeur). Le contour coloré reprend la ligne de la branche,
 * joint en pointillé à ses voisines d'un même groupe.
 */
@Composable
internal fun RiverBubble(
    content: RiverBubbleContent,
    contentWidth: Dp,
    actions: RiverBubbleActions,
    modifier: Modifier = Modifier,
) {
    val expired by rememberRiverExpiry(content)
    EphemeralBurnVisibility(
        visible = !expired,
        isOutgoing = content.bubble.isViewer,
        seedKey = content.bubble.messageId,
    ) {
        RiverBubbleBody(content, contentWidth, actions, modifier)
    }
}

/**
 * L'échéance d'un éphémère, lue SANS horloge par image : une seule attente jusqu'à l'instant dit,
 * puis la bulle se retire avec l'animation du fil (`MessageBubble`, rendu `isEphemeralExpired`).
 */
@Composable
private fun rememberRiverExpiry(content: RiverBubbleContent): State<Boolean> =
    produceState(RiverRenderingBuilder.isExpired(content, System.currentTimeMillis()), content.expiresAtMs) {
        val deadline = content.expiresAtMs ?: return@produceState
        val wait = deadline - System.currentTimeMillis()
        if (wait > 0) delay(wait)
        value = true
    }

@Composable
private fun RiverBubbleBody(
    content: RiverBubbleContent,
    contentWidth: Dp,
    actions: RiverBubbleActions,
    modifier: Modifier,
) {
    Column(modifier.width(contentWidth)) {
        if (!content.groupPosition.joinsAbove) Spacer(Modifier.height(RiverMetrics.Row.GAP.dp))
        if (content.bubble.isSystem) {
            SystemNotice(content)
        } else {
            SpeechRow(content, contentWidth, actions)
        }
    }
}

@Composable
private fun SystemNotice(content: RiverBubbleContent) {
    val muted = MeeshyTheme.tokens.textMuted
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
        modifier = Modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) { contentDescription = content.text },
    ) {
        if (content.timeString.isNotEmpty()) {
            Text(content.timeString, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, color = muted.copy(alpha = muted.alpha * 0.7f))
        }
        Text(content.text, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = muted, textAlign = TextAlign.Center)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SpeechRow(content: RiverBubbleContent, contentWidth: Dp, actions: RiverBubbleActions) {
    val laneColor = remember(content.colorSeed) { riverLaneColor(content.colorSeed) }
    val messageId = content.bubble.messageId
    val openInThread = stringResource(R.string.riviere_bubble_open_in_thread)
    val moreActions = stringResource(R.string.riviere_bubble_actions)
    val spoken = spokenLabel(content)
    Column(
        verticalArrangement = Arrangement.spacedBy(RiverMetrics.Bubble.BASE_GAP.dp),
        modifier = Modifier
            .alpha(if (content.isPending) 0.7f else 1f)
            .semantics(mergeDescendants = true) {
                contentDescription = spoken
                customActions = listOf(
                    CustomAccessibilityAction(openInThread) { actions.onOpenInThread(messageId); true },
                    CustomAccessibilityAction(moreActions) { actions.onLongPress(messageId); true },
                )
            }
            .combinedClickable(onClick = { actions.onTap(messageId) }, onLongClick = { actions.onLongPress(messageId) }),
    ) {
        if (content.bubble.isFirstInGroup) IdentityHeader(content, laneColor, contentWidth, actions)
        val sticker = content.sticker
        if (sticker == null) MessageBox(content, contentWidth, laneColor, actions) else StickerBox(sticker, content, contentWidth)
    }
}

/**
 * Le sticker de la Rivière (#14534, iOS `FocalRow.stickerBlock`) : ni fond ni contour, le dessin posé dans le couloir
 * de sa voix, l'heure dessous comme sous une bulle. Un couloir trop étroit réduit le film, jamais sa marge.
 */
@Composable
private fun StickerBox(sticker: BubbleStickerSpec, content: RiverBubbleContent, contentWidth: Dp) {
    val side = StickerBoxLaw.filmSideWithin(width = contentWidth.value, preferred = FocalMetrics.Sticker.SIDE.toFloat()).dp
    Column(verticalArrangement = Arrangement.spacedBy(RiverMetrics.Bubble.BASE_GAP.dp), modifier = Modifier.width(contentWidth)) {
        if (content.isAgentGenerated) AgentGeneratedLabel()
        val spec = content.blurReveal
        if (spec == null) {
            MessageStickerArtwork(sticker, side = side)
        } else {
            BubbleBlurReveal(content.bubble.messageId, spec, shape = RoundedCornerShape(MeeshyRadius.md)) {
                MessageStickerArtwork(sticker, side = side)
            }
        }
        if (content.timeString.isNotEmpty()) {
            Text(text = content.timeString, color = metaTint(), fontSize = FocalMetrics.Time.SIZE.toFloat().sp)
        }
    }
}

@Composable
private fun spokenLabel(content: RiverBubbleContent): String {
    val body = when {
        content.protection == RiverProtection.END_TO_END_SEALED -> stringResource(BubbleEndToEndSeal.label(content.endToEndSeal))
        content.protection == RiverProtection.BURNED -> stringResource(UiR.string.bubble_burned_a11y)
        content.blurReveal != null -> ""
        else -> content.text
    }
    val reply = content.replyPreview?.let { stringResource(R.string.riviere_bubble_reply_to, it.authorDisplayName) }
    val generated = if (content.isAgentGenerated) stringResource(UiR.string.agent_message_generated) else null
    val external = if (content.isExternalOrigin) stringResource(UiR.string.bubble_origin_external) else null
    return listOfNotNull(content.senderDisplayName, generated, body.ifBlank { null }, external, content.timeString.ifBlank { null }, reply)
        .joinToString(", ")
}

@Composable
private fun MessageBox(content: RiverBubbleContent, contentWidth: Dp, laneColor: Color, actions: RiverBubbleActions) {
    val tokens = MeeshyTheme.tokens
    val shape = remember(content.groupPosition) { riverBubbleShape(content.groupPosition) }
    val pad = RiverMetrics.Bubble.CONTENT_PADDING.dp
    Column(
        verticalArrangement = Arrangement.spacedBy(RiverMetrics.Bubble.BASE_GAP.dp),
        modifier = Modifier
            .width(contentWidth)
            .clip(shape)
            .background(tokens.backgroundSecondary, shape)
            .riverBubbleOutline(content.groupPosition, content.layout, laneColor, tokens.hairline)
            .padding(pad),
    ) {
        if (content.isAgentGenerated) AgentGeneratedLabel()
        if (content.isForwarded) ForwardedLine(content.forwardAttribution)
        content.storyReply?.let { story ->
            RiverStoryCitation(
                story = story,
                accentColor = laneColor,
                onOpen = story.postId?.takeIf { story.opensTarget }?.let { postId -> { actions.onOpenStory(postId) } },
            )
        }
        content.replyPreview?.let { QuotedReply(it, content.bubble.messageId, content.bubble.replyToMessageId, laneColor, actions) }
        BubbleBody(content, laneColor)
        content.attachments?.let { source -> RiverAttachments(source, content, laneColor, actions) }
        if (content.timeString.isNotEmpty()) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs, Alignment.End),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth(),
            ) {
                if (content.isExternalOrigin) ExternalOriginMark(metaTint())
                Text(text = content.timeString, color = metaTint(), fontSize = FocalMetrics.Time.SIZE.toFloat().sp)
            }
        }
    }
}

@Composable
private fun metaTint(): Color =
    if (MeeshyTheme.isDark) {
        Color.White.copy(alpha = FocalMetrics.MetaText.DARK_OPACITY.toFloat())
    } else {
        Color.Black.copy(alpha = FocalMetrics.MetaText.LIGHT_OPACITY.toFloat())
    }

@Composable
private fun ForwardedLine(attribution: ForwardAttribution) {
    Text(
        text = when (attribution) {
            is ForwardAttribution.Group -> stringResource(UiR.string.bubble_forwarded_from, attribution.name)
            is ForwardAttribution.Person -> stringResource(UiR.string.bubble_forwarded_from_person, attribution.name)
            ForwardAttribution.Anonymous -> stringResource(UiR.string.bubble_forwarded)
        },
        color = metaTint(),
        fontSize = 12.sp,
        fontStyle = FontStyle.Italic,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/**
 * La citation tient sur UNE ligne, sous un rail à la couleur de la voix ; elle mène à sa cible. Une image ou une vidéo
 * citée s'affiche sous la ligne, que le même rail longe : son toucher ouvre la pièce, le reste de la citation saute. Une
 * pièce sans vignette (fichier, vocal) porte l'icône de sa nature sur la ligne ; un message supprimé dit qu'il l'est.
 */
@Composable
private fun QuotedReply(reply: RiverReplyPreview, messageId: String, targetId: String?, laneColor: Color, actions: RiverBubbleActions) {
    val hint = stringResource(R.string.riviere_bubble_reply_hint)
    val follow: (() -> Unit)? = targetId?.let { id -> { actions.onOpenReply(id) } }
    val words = when {
        reply.isDeleted -> stringResource(UiR.string.bubble_message_deleted)
        reply.text.isEmpty() -> replyMediaLabel(reply.mediaKind).orEmpty()
        else -> reply.text
    }
    Column {
        Row(
            Modifier
                .height(IntrinsicSize.Min)
                .let { base -> if (follow == null) base else base.clickable(onClickLabel = hint, onClick = follow) },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            QuoteRail(laneColor)
            if (reply.thumbnailUrl == null) QuotedMediaIcon(reply.mediaKind, metaTint(), Modifier.padding(start = MeeshySpacing.sm))
            Text(
                text = listOf(reply.authorDisplayName, words).filter { it.isNotEmpty() }.joinToString(" · "),
                color = metaTint(),
                fontSize = (BubbleTextStyle.fontSize.value - 2f).sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = MeeshySpacing.sm),
            )
        }
        reply.thumbnailUrl?.let { url ->
            Row(
                Modifier
                    .height(IntrinsicSize.Min)
                    .let { base -> if (follow == null) base else base.clickable(onClick = follow) },
            ) {
                QuoteRail(laneColor)
                RiverQuotedMediaFace(
                    thumbnailUrl = url,
                    tint = laneColor,
                    onClick = targetId?.let { id -> { actions.onOpenQuotedMedia(messageId, id) } },
                    modifier = Modifier.padding(start = MeeshySpacing.sm, top = MeeshySpacing.xs),
                    isVideo = reply.mediaKind == ReplyMediaKind.Video,
                )
            }
        }
    }
}

@Composable
private fun QuoteRail(laneColor: Color) {
    Box(
        Modifier
            .width(FocalMetrics.Quote.RAIL_WIDTH.toFloat().dp)
            .fillMaxHeight()
            .background(laneColor.copy(alpha = 0.6f)),
    )
}

/** Les pièces de la bulle : les atomes de la rangée plate, voilés comme le texte tant que la révélation n'a pas eu lieu. */
@Composable
private fun RiverAttachments(source: BubbleContent, content: RiverBubbleContent, laneColor: Color, actions: RiverBubbleActions) {
    val callbacks = remember(source, actions) { actions.attachmentCallbacks(source) }
    val playback by rememberBubbleVoicePlayback(actions.audioPlayer, source.audios)
    val block: @Composable () -> Unit = {
        RiverAttachmentBlock(source, MeeshyTheme.tokens.textPrimary, callbacks, playback, laneColor)
    }
    val spec = content.blurReveal
    if (spec == null) {
        block()
    } else {
        BubbleBlurReveal(content.bubble.messageId, spec, shape = RoundedCornerShape(MeeshyRadius.md)) { block() }
    }
}

@Composable
private fun BubbleBody(content: RiverBubbleContent, laneColor: Color) {
    when (content.protection) {
        RiverProtection.END_TO_END_SEALED -> MutedLine(stringResource(BubbleEndToEndSeal.label(content.endToEndSeal)))
        RiverProtection.BURNED -> MutedLine(stringResource(UiR.string.bubble_burned))
        RiverProtection.NONE -> {
            if (content.text.isBlank()) return
            val spec = content.blurReveal
            val body: @Composable () -> Unit = {
                val emojiSize = content.emojiFontSizeSp
                if (emojiSize != null) RiverEmojiText(content.text, emojiSize) else RiverText(content, laneColor)
            }
            if (spec == null) {
                body()
            } else {
                BubbleBlurReveal(content.bubble.messageId, spec, shape = RoundedCornerShape(MeeshyRadius.md)) { body() }
            }
        }
    }
}

@Composable
private fun MutedLine(text: String) {
    Text(text, style = BubbleTextStyle, fontStyle = FontStyle.Italic, color = MeeshyTheme.tokens.textMuted)
}

/**
 * Le texte PRISME servi par le fil ; un message très long s'ouvre sur son extrait, et « Lire la suite » l'affiche en
 * entier pour toute la durée d'ouverture du fil — aucun « Réduire » (#16465, iOS #16463).
 */
@Composable
private fun RiverText(content: RiverBubbleContent, laneColor: Color) {
    val excerpt = remember(content.text) { LongMessageExcerpt.of(content.text) }
    var expanded by rememberSaveable(content.bubble.messageId) { mutableStateOf(false) }
    val reduce = LocalReduceMotion.current
    Column(if (reduce) Modifier else Modifier.animateContentSize(MeeshyMotion.springDefault())) {
        ProvideSpokenLanguage(content.textLanguage) {
            RichMessageText(
                text = if (excerpt.truncated && !expanded) excerpt.excerpt + "…" else content.text,
                color = MeeshyTheme.tokens.textPrimary,
                style = BubbleTextStyle,
                linkColor = laneColor,
            )
        }
        AnimatedVisibility(
            visible = excerpt.truncated && !expanded,
            enter = meeshyPopIn(reduce),
            exit = meeshyPopOut(reduce),
            label = "river-read-more",
        ) {
            Text(
                text = stringResource(UiR.string.message_long_read_more),
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = laneColor,
                modifier = Modifier
                    .minimumInteractiveComponentSize()
                    .clip(RoundedCornerShape(MeeshyRadius.sm))
                    .clickable(role = Role.Button) { expanded = true }
                    .padding(vertical = MeeshySpacing.xxs),
            )
        }
    }
}

/**
 * L'en-tête d'identité de la tête de groupe : pastille 22, nom à la couleur de la voix, fiche au toucher. La rangée n'est
 * pas découpée : sous un contour, le point de présence déborde l'avatar (#20532).
 */
@Composable
private fun IdentityHeader(content: RiverBubbleContent, laneColor: Color, contentWidth: Dp, actions: RiverBubbleActions) {
    val identity = content.identity
    val profile = identity?.profile
    val viewProfile = stringResource(UiR.string.bubble_view_profile)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
        modifier = Modifier
            .width(contentWidth)
            .let { base ->
                if (profile == null) base
                else base.clickable(onClickLabel = viewProfile) { actions.onOpenProfile(profile) }
            },
    ) {
        MeeshyAvatar(
            name = content.senderDisplayName,
            size = FocalMetrics.Avatar.SIZE.toFloat().dp,
            containerColor = laneColor,
            storyRing = identity?.storyRing ?: me.meeshy.ui.component.StoryRingState.None,
            presence = rememberPresence(identity?.userId),
            here = rememberConversationHere(identity?.userId, identity?.conversationId),
            imageUrl = identity?.avatarUrl,
            decorRing = identity?.avatarRing,
        )
        Text(
            text = content.senderDisplayName,
            color = laneColor,
            fontSize = 13.sp,
            fontWeight = FontWeight.ExtraBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = contentWidth * RiverMetrics.Bubble.IDENTITY_NAME_MAX_WIDTH.toFloat()),
        )
    }
}
