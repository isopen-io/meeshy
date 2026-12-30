package me.meeshy.ui.component.bubble

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import me.meeshy.sdk.model.waveform.AudioRingPercentPlacement
import me.meeshy.sdk.model.waveform.AudioRingHost
import me.meeshy.sdk.model.playback.BubbleVoiceProjection
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.audio.AudioProgressRingFrame
import me.meeshy.ui.component.contentcard.ContentLinkCard
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * The quoted-message section of a bubble: shown when the message replies to another one (even a
 * deleted one). A blank quoted text falls back to the media label ("Photo", "Audio", "Attachment"), then to
 * the deleted label. The preview is tappable only when the quoted message id is known.
 */
@Composable
internal fun BubbleReplySection(
    content: BubbleContent,
    onColor: Color,
    onReplyPreviewClick: (() -> Unit)?,
    onQuotedAudioClick: ((BubbleAudio) -> Unit)? = null,
    quotedPlayback: BubbleAudioPlayback? = null,
    onQuotedAudioFullscreen: (() -> Unit)? = null,
) {
    if (content.replyToText == null && !content.replyToDeleted) return
    val voice = content.replyToAudio?.takeIf { !content.replyToDeleted }
    val live = quotedPlayback?.takeIf { BubbleVoiceProjection.followsQuote(it.attachmentId, voice?.attachmentId) }
    val mediaLabel = quotedMediaLabel(content)
    val card = content.replyToContentLink.takeIf { !content.replyToDeleted }
    val cards = LocalContentLinkCards.current
    val showsCard = card != null && cards != null
    val replyText = content.replyToText?.takeIf { it.isNotBlank() }
        ?: mediaLabel
        ?: if (showsCard) "" else stringResource(R.string.bubble_message_deleted)
    ReplyPreview(
        senderName = content.replyToSenderName,
        previewText = replyText,
        mediaKind = if (content.replyToDeleted) ReplyMediaKind.None else content.replyToMediaKind,
        thumbnailUrl = content.replyToThumbnailUrl,
        accentColor = onColor,
        onClick = onReplyPreviewClick?.takeIf { content.replyToId != null },
        onPlayVoice = voice?.let { audio -> onQuotedAudioClick?.let { click -> { click(audio) } } },
        voicePlayback = live,
        onVoiceFullscreen = onQuotedAudioFullscreen?.takeIf { content.replyToMediaKind != ReplyMediaKind.Image },
        modifier = Modifier.padding(bottom = MeeshySpacing.xs),
    )
    // Répondre à un message-carte montre la carte, la réponse dessous — comme une image citée (iOS
    // `QuotedContentLinkCard`). Son toucher ouvre le flux du contenu ; le reste de la citation saute au cité.
    if (card != null && cards != null) {
        ContentLinkCard(
            target = card,
            cards = cards,
            modifier = Modifier.fillMaxWidth().padding(bottom = MeeshySpacing.xs),
        )
    }
}

/** Le mot qui nomme le média cité quand il ne dit rien de lui-même, le même dans la bulle et dans la rangée focale. */
@Composable
internal fun quotedMediaLabel(content: BubbleContent): String? =
    if (content.replyToAudio != null && !content.replyToDeleted) {
        stringResource(R.string.media_label_audio)
    } else {
        replyMediaLabel(content.replyToMediaKind)
    }

@Composable
private fun replyMediaLabel(kind: ReplyMediaKind): String? = when (kind) {
    ReplyMediaKind.Image -> stringResource(R.string.bubble_reply_photo)
    ReplyMediaKind.Video -> stringResource(R.string.media_label_video)
    ReplyMediaKind.File -> stringResource(R.string.bubble_reply_attachment)
    ReplyMediaKind.None -> null
}

@Composable
private fun ReplyPreview(
    senderName: String?,
    previewText: String,
    mediaKind: ReplyMediaKind,
    thumbnailUrl: String?,
    accentColor: Color,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    onPlayVoice: (() -> Unit)? = null,
    voicePlayback: BubbleAudioPlayback? = null,
    onVoiceFullscreen: (() -> Unit)? = null,
) {
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(MeeshyRadius.sm))
            .let { base -> if (onClick == null) base else base.clickable(onClick = onClick) }
            .background(accentColor.copy(alpha = 0.12f))
            .padding(vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .width(2.dp)
                .fillMaxHeight()
                .background(accentColor),
        )
        if (thumbnailUrl != null) {
            Box(
                modifier = Modifier
                    .padding(start = MeeshySpacing.xs)
                    .size(QUOTED_THUMBNAIL_SIZE)
                    .clip(RoundedCornerShape(MeeshyRadius.sm))
                    .background(accentColor.copy(alpha = 0.15f)),
                contentAlignment = Alignment.Center,
            ) {
                AsyncImage(
                    model = thumbnailUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.matchParentSize(),
                )
                if (mediaKind == ReplyMediaKind.Video) {
                    Box(Modifier.matchParentSize().background(MeeshyMediaChromeColors.ScrimSoft))
                    Icon(
                        imageVector = MeeshyIcons.Play,
                        contentDescription = null,
                        tint = MeeshyMediaChromeColors.OnMedia,
                        modifier = Modifier.size(QUOTED_PLAY_GLYPH_SIZE),
                    )
                }
            }
        }
        Column(
            modifier = Modifier.padding(
                start = MeeshySpacing.xs,
                end = MeeshySpacing.sm,
            ),
        ) {
            if (senderName != null) {
                Text(
                    text = senderName,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = accentColor,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                val mediaIcon = when (mediaKind) {
                    ReplyMediaKind.Image -> MeeshyIcons.PhotoFilled
                    ReplyMediaKind.Video -> MeeshyIcons.Video
                    ReplyMediaKind.File -> MeeshyIcons.AttachFile
                    ReplyMediaKind.None -> null
                }
                if (mediaIcon != null && thumbnailUrl == null) {
                    Icon(
                        imageVector = mediaIcon,
                        contentDescription = null,
                        tint = accentColor.copy(alpha = 0.8f),
                        modifier = Modifier
                            .padding(end = 2.dp)
                            .size(14.dp),
                    )
                }
                if (previewText.isNotEmpty()) {
                    Text(
                        text = previewText,
                        style = MaterialTheme.typography.bodySmall,
                        color = accentColor.copy(alpha = 0.8f),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        if (onPlayVoice != null) {
            QuotedVoiceButton(
                playback = voicePlayback,
                accentColor = accentColor,
                onPlayVoice = onPlayVoice,
                onFullscreen = onVoiceFullscreen,
                modifier = Modifier.padding(end = MeeshySpacing.xs),
            )
        }
    }
}

/**
 * Le bouton lecture d'un vocal cité : le petit disque de verre du kit, cerclé de l'avancement dès que CE vocal est
 * chargé (le pourcentage à midi ouvre le plein écran), et l'icône pause tant qu'il joue.
 */
@Composable
private fun QuotedVoiceButton(
    playback: BubbleAudioPlayback?,
    accentColor: Color,
    onPlayVoice: () -> Unit,
    onFullscreen: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val reduceMotion = LocalReduceMotion.current
    val playing = playback?.isPlaying == true
    val fraction = rememberUpdatedState((playback?.progress ?: 0f).toDouble())
    AudioProgressRingFrame(
        fraction = { fraction.value },
        discDiameter = MeeshyGlassButtonSize.S36.diameterDp.dp,
        accent = accentColor,
        ink = accentColor,
        isLive = playing,
        modifier = modifier,
        showsProgress = playback != null,
        onFullscreen = onFullscreen,
        percentPlacement = AudioRingPercentPlacement.of(AudioRingHost.QUOTED_REPLY),
    ) {
        MeeshyGlassButton(
            label = stringResource(if (playing) R.string.fullscreen_pause else R.string.media_audio_play),
            onClick = onPlayVoice,
            size = MeeshyGlassButtonSize.S36,
            tint = accentColor,
        ) { glyphSize ->
            AnimatedContent(
                targetState = playing,
                transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
                contentAlignment = Alignment.Center,
                label = "quotedVoicePlayPause",
            ) { isPlaying ->
                Icon(
                    imageVector = if (isPlaying) MeeshyIcons.Pause else MeeshyIcons.Play,
                    contentDescription = null,
                    modifier = Modifier.size(glyphSize),
                )
            }
        }
    }
}

private val QUOTED_THUMBNAIL_SIZE = 32.dp
private val QUOTED_PLAY_GLYPH_SIZE = 18.dp
