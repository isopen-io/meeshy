package me.meeshy.ui.component.bubble

import android.net.Uri
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.Image
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import me.meeshy.sdk.model.media.VideoDisplayAspect
import me.meeshy.sdk.model.media.VideoDisplayAspectCache
import me.meeshy.sdk.model.media.formatMediaDuration
import me.meeshy.sdk.model.piece.PieceBadge
import me.meeshy.ui.R
import me.meeshy.ui.component.media.rememberThumbHashPainter
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyGlassButtonFace
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.viewer.VideoFirstFrameExtractor
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private val VIDEO_WIDTH = 252.dp

/** Le cache de session des ratios d'affichage, par URL : une vidéo déjà vue se dessine juste dès sa seconde apparition. */
internal val BubbleVideoAspectCache = VideoDisplayAspectCache()

/** Le ratio d'une vidéo de bulle : le cache (asset résolu), sinon la métadonnée, sinon 16:9 — jamais plus étroit que 9:16. */
internal fun bubbleVideoRatio(video: BubbleVideo, cache: VideoDisplayAspectCache = BubbleVideoAspectCache): Double {
    val cached = video.url?.let(cache::ratio)
    return VideoDisplayAspect.bubbleRatio(
        VideoDisplayAspect.resolve(assetWidth = null, assetHeight = null, rotationDegrees = 0, thumbnailRatio = cached, metadataRatio = video.metadataRatio),
    )
}

/**
 * La vidéo d'un message, dans la bulle (iOS `MeeshyVideoPlayer` `.inline`) : son poster (la vignette servie, ou la
 * première image d'un envoi local, tout de suite), sa durée, une barre de reprise, et — à la place du bouton lecture —
 * son état : anneau de transfert, ou « Vidéo indisponible. Réessayer. ». Une vidéo distante garde le bouton lecture, son
 * poids écrit dessous : le toucher la lit en streaming, il ne la télécharge pas d'abord (#25952). Un toucher ouvre la
 * vidéo dans le lecteur de Meeshy (jamais un `ACTION_VIEW`). Une vidéo protégée ne montre aucun poster.
 */
@Composable
internal fun BubbleVideoRow(
    video: BubbleVideo,
    badge: PieceBadge,
    accent: Color,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(MeeshyRadius.md)
    val openLabel = stringResource(R.string.bubble_file_open)
    Box(
        modifier = modifier
            .width(VIDEO_WIDTH)
            .aspectRatio(bubbleVideoRatio(video).toFloat())
            .clip(shape)
            .background(Color.Black)
            .let { base ->
                if (onClick == null) base
                else base.clickable(onClick = onClick).semantics {
                    role = Role.Button
                    contentDescription = openLabel
                }
            },
    ) {
        if (!video.isProtected) VideoPoster(video)
        VideoStateBadge(video, badge)
        if (!video.isProtected) {
            MediaConsumptionProgressBar(
                accent = accent,
                modifier = Modifier.align(Alignment.BottomCenter),
                served = video.servedConsumption,
                totalDurationSeconds = (video.durationSeconds ?: 0).toDouble(),
            )
        }
        formatMediaDuration(video.durationSeconds?.toDouble())?.let { label ->
            Text(
                text = label,
                color = MeeshyMediaChromeColors.OnMedia,
                style = androidx.compose.material3.MaterialTheme.typography.labelSmall,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(MeeshySpacing.xs)
                    .clip(CircleShape)
                    .background(MeeshyMediaChromeColors.Scrim)
                    .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
            )
        }
    }
}

/**
 * L'affiche de la vidéo : sa vignette, la première image d'un envoi local, ou le flou servi. À l'accusé, l'affiche locale
 * déjà peinte reste à l'écran jusqu'à ce que celle du serveur le soit, et reste tout court si le serveur n'en a pas (#25952).
 */
@Composable
internal fun VideoPoster(video: BubbleVideo) {
    val continuity = remember { SentPieceContinuity() }
    val painted = remember { PaintedPoster() }
    val held = if (continuity.follows(video.isOnDevice, video.url)) painted.painter else null
    val waiting = held ?: rememberThumbHashPainter(video.thumbHash)
    if (video.thumbnailUrl != null) {
        AsyncImage(
            model = video.thumbnailUrl,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            placeholder = waiting,
            error = held,
            onSuccess = { painted.painter = it.painter },
            modifier = Modifier.fillMaxSize(),
        )
        return
    }
    val frame = if (video.isOnDevice) rememberLocalFirstFrame(video.url) else null
    if (frame != null) painted.painter = frame
    (frame ?: waiting)?.let {
        Image(painter = it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
    }
}

/** L'affiche peinte en dernier à cette place. Une première image extraite n'est dans aucun cache : on la tient ici. */
private class PaintedPoster {
    var painter: Painter? = null
}

@Composable
private fun rememberLocalFirstFrame(url: String?): Painter? {
    val frame by produceState<Painter?>(null, url) {
        val path = url?.takeIf { it.startsWith("file://") }?.let { Uri.parse(it).path }
        value = path?.let { VideoFirstFrameExtractor.extractFromFile(it)?.asImageBitmap() }?.let(::BitmapPainter)
    }
    return frame
}

private enum class VideoBadgeFace { Play, Transferring, Failed }

/**
 * L'état de la vidéo, au centre du poster : le disque lecture de verre du kit — le poids d'une vidéo distante écrit
 * dessous, sur le grand disque seulement —, l'anneau de transfert du kit, ou la pastille « indisponible ».
 * Un état remplace l'autre par le rebond Meeshy. Décoratif : la bulle
 * entière est le bouton nommé. La case d'une grille le monte aussi, en [size] réduite sur une demi-hauteur.
 *
 * **Une vidéo qui PART montre l'anneau d'envoi, pas Play** (#25140) : les octets en vol de son téléversement se lisent
 * ICI ([rememberPieceUpload]), si bien que seul ce badge recompose pendant l'envoi — jamais la bulle ni le poster.
 */
@Composable
internal fun BoxScope.VideoStateBadge(
    video: BubbleVideo,
    badge: PieceBadge,
    size: MeeshyGlassButtonSize = MeeshyGlassButtonSize.S44,
) {
    val reduceMotion = LocalReduceMotion.current
    val upload = rememberPieceUpload(video.attachmentId)
    val shown = if (upload != null) PieceBadge.Uploading(upload.sent, upload.total) else badge
    val face = when {
        shown is PieceBadge.Uploading || shown is PieceBadge.Downloading -> VideoBadgeFace.Transferring
        shown is PieceBadge.Failed && !video.isOnDevice -> VideoBadgeFace.Failed
        else -> VideoBadgeFace.Play
    }
    AnimatedContent(
        targetState = face,
        modifier = Modifier.align(Alignment.Center),
        transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
        contentAlignment = Alignment.Center,
        label = "bubbleVideoStateBadge",
    ) { faceShown ->
        when (faceShown) {
            VideoBadgeFace.Play -> MeeshyGlassButtonFace(
                icon = MeeshyIcons.Play,
                size = size,
                tone = MeeshyGlassTone.Deep,
                modifier = Modifier.clearAndSetSemantics { },
            )
            VideoBadgeFace.Transferring -> PieceTransferRing(
                badge = shown,
                diameter = size.diameterDp.dp,
                showsBytes = size == MeeshyGlassButtonSize.S44,
            )
            VideoBadgeFace.Failed -> VideoBadgePill(stringResource(R.string.media_video_unavailable_retry))
        }
    }
    val remoteBytes = (shown as? PieceBadge.Idle)?.sizeBytes?.takeIf { !video.isOnDevice && size == MeeshyGlassButtonSize.S44 }
    if (remoteBytes != null) {
        Text(
            text = formatFileSize(remoteBytes),
            color = MeeshyMediaChromeColors.OnMedia,
            style = androidx.compose.material3.MaterialTheme.typography.labelSmall,
            modifier = Modifier
                .align(Alignment.Center)
                .offset(y = (size.diameterDp / 2f).dp + MeeshySpacing.md)
                .clip(CircleShape)
                .background(MeeshyMediaChromeColors.Scrim)
                .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
        )
    }
}

@Composable
private fun VideoBadgePill(text: String) {
    Text(
        text = text,
        color = MeeshyMediaChromeColors.OnMedia,
        style = androidx.compose.material3.MaterialTheme.typography.labelMedium,
        modifier = Modifier.clip(CircleShape).background(MeeshyMediaChromeColors.Scrim).padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
    )
}
