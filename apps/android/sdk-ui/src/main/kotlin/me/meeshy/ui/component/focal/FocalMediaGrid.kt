package me.meeshy.ui.component.focal

import android.os.Build
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import me.meeshy.ui.component.bubble.BlurVeil
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.BlurRevealLifecycle
import me.meeshy.sdk.model.ImageRequestSizing
import me.meeshy.sdk.model.media.formatMediaDuration
import me.meeshy.sdk.model.piece.PieceBadge
import me.meeshy.sdk.model.reading.focal.AttachmentReactionOffer
import me.meeshy.sdk.model.reading.focal.FocalCellLabel
import me.meeshy.sdk.model.reading.focal.FocalCellMediaLayer
import me.meeshy.sdk.model.reading.focal.FocalCellTap
import me.meeshy.sdk.model.reading.focal.FocalCellVeil
import me.meeshy.sdk.model.reading.focal.FocalMediaGridLayout
import me.meeshy.sdk.model.reading.focal.FocalMetrics
import me.meeshy.sdk.model.reading.focal.FocalMediaProtection
import me.meeshy.sdk.model.reading.focal.FocalMediaProtectionState
import me.meeshy.sdk.model.reading.focal.FocalMediaSlot
import me.meeshy.sdk.model.reading.focal.FocalProtectedMedia
import me.meeshy.sdk.model.reading.focal.MediaGridLayout
import me.meeshy.ui.R
import me.meeshy.ui.component.bubble.BubbleCallbacks
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFile
import me.meeshy.ui.component.bubble.BubbleImage
import me.meeshy.ui.component.bubble.BubblePolicyImage
import me.meeshy.ui.component.bubble.BubbleVideo
import me.meeshy.ui.component.bubble.LocalBubbleFileTransfers
import me.meeshy.ui.component.bubble.MediaConsumptionProgressBar
import me.meeshy.ui.component.bubble.PieceUploadOverlay
import me.meeshy.ui.component.bubble.VideoStateBadge
import me.meeshy.ui.component.bubble.VideoPoster
import me.meeshy.ui.component.bubble.bubbleImageContentDescription
import me.meeshy.ui.component.bubble.bubbleVideoRatio
import me.meeshy.ui.component.bubble.opensOnTap
import me.meeshy.ui.component.bubble.rememberVideoAutoDownloadBadge
import me.meeshy.ui.component.bubble.tileAt
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyReducedFadeIn
import me.meeshy.ui.motion.meeshyReducedFadeOut
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshySpacing

/** Une case de la grille : une photo (son rang parmi les photos, pour l'ouverture) ou une vidéo (sa pièce de fichier). */
@Immutable
internal sealed interface FocalVisual {
    val attachmentId: String
    val media: FocalProtectedMedia

    data class Photo(val image: BubbleImage, val imageIndex: Int) : FocalVisual {
        override val attachmentId: String get() = image.attachmentId
        override val media: FocalProtectedMedia
            get() = FocalProtectedMedia(image.isBlurred, image.isViewOnce, image.viewOnceCount)
    }

    data class Clip(val video: BubbleVideo, val file: BubbleFile?) : FocalVisual {
        override val attachmentId: String get() = video.attachmentId
        override val media: FocalProtectedMedia
            get() = FocalProtectedMedia(video.isBlurred, video.isViewOnce, video.viewOnceCount)
    }
}

/** Photos puis vidéos jointes à une seule grille (iOS `visualGrid`). */
internal fun focalVisuals(content: BubbleContent): List<FocalVisual> =
    content.images.mapIndexed { index, image -> FocalVisual.Photo(image, index) } +
        content.videos.map { video -> FocalVisual.Clip(video, content.files.firstOrNull { it.attachmentId == video.attachmentId }) }

/** Les dimensions servies de la photo SEULE (la loi d'image seule les lit) ; `null` pour tout autre assemblage. */
internal fun focalSoloImageSize(visuals: List<FocalVisual>): Pair<Int?, Int?>? =
    (visuals.singleOrNull() as? FocalVisual.Photo)?.image?.let { it.width to it.height }

private val CellSpacing = FocalMediaGridLayout.GRID_SPACING.dp

/**
 * Le rapport (largeur ÷ hauteur) de chaque case, dans l'ordre : celui que le média dit, `null` quand il se tait — la loi
 * de grille retient alors 4/3. Une vidéo ne dit que sa métadonnée : le rapport d'affichage que son lecteur apprend en
 * la résolvant ne bougerait pas une grille déjà posée.
 */
internal fun focalCellRatios(visuals: List<FocalVisual>): List<Double?> = visuals.map { visual ->
    when (visual) {
        is FocalVisual.Photo -> MediaGridLayout.ratioOf(visual.image.width, visual.image.height)
        is FocalVisual.Clip -> visual.video.metadataRatio
    }
}

/**
 * Les cotes de chaque case (dp) pour des pièces de rapports [ratios] dans [maxWidth] (#25144) : une pièce seule garde ses
 * lois de solo (une vidéo suit son format, une photo ses dimensions, sinon 300 × 240) ; de deux à quatre, la loi de grille
 * aux rapports de ses pièces — ni hauteur fixe, ni case carrée. UNE case par pièce dessinée, toujours : une colonne sans
 * largeur (parent écrasé le temps d'une transition) laisse des cases de taille nulle, jamais une liste trop courte.
 */
internal fun focalCellSizes(
    ratios: List<Double?>,
    maxWidth: Float,
    soloVideoRatio: Float?,
    soloImageSize: Pair<Int?, Int?>? = null,
): List<FocalMediaSlot> = when {
    ratios.size != 1 -> FocalMediaGridLayout.slots(ratios, maxWidth)
        .ifEmpty { List(minOf(ratios.size, MediaGridLayout.MAX_CELLS)) { FocalMediaSlot(width = 0f, height = 0f) } }
    soloVideoRatio != null -> listOf(FocalMediaGridLayout.soloVideoSlot(soloVideoRatio, maxWidth))
    else -> listOf(FocalMediaGridLayout.soloImageSlot(soloImageSize?.first, soloImageSize?.second, maxWidth))
}

/**
 * La grille visuelle de la rangée plate (iOS `FocalMediaGridLayout`) : un média seul suit son format (une vidéo) ou ses
 * dimensions (une photo), de deux à quatre la grille suit les RAPPORTS de ses pièces (#25144) — deux paysages côte à
 * côte sans rognage, un héros et deux cases empilées, deux rangées — avec « +N » sur la quatrième case au-delà. Largeur
 * 300 au plus, réduite par la colonne ; espacement 2, rayon 16.
 */
@Composable
internal fun FocalMediaGrid(
    visuals: List<FocalVisual>,
    callbacks: BubbleCallbacks,
    modifier: Modifier = Modifier,
    accent: Color = Color.Unspecified,
) {
    if (visuals.isEmpty()) return
    BoxWithConstraints(modifier) {
        val width = minOf(FocalMediaGridLayout.GRID_MAX_WIDTH, maxWidth.value.takeIf { it.isFinite() } ?: FocalMediaGridLayout.GRID_MAX_WIDTH)
        val solo = (visuals.singleOrNull() as? FocalVisual.Clip)?.let { bubbleVideoRatio(it.video).toFloat() }
        val sizes = focalCellSizes(focalCellRatios(visuals), width, solo, focalSoloImageSize(visuals))
        val isSolo = visuals.size == 1
        val cell: @Composable (Int) -> Unit = { i ->
            FocalGridCell(visuals[i], sizes[i], isSolo, callbacks, accent)
        }
        when {
            visuals.size == 1 || visuals.size == 2 -> Row(horizontalArrangement = Arrangement.spacedBy(CellSpacing)) {
                visuals.indices.forEach { cell(it) }
            }
            visuals.size == 3 -> Row(horizontalArrangement = Arrangement.spacedBy(CellSpacing)) {
                cell(0)
                Column(verticalArrangement = Arrangement.spacedBy(CellSpacing)) { cell(1); cell(2) }
            }
            else -> Column(verticalArrangement = Arrangement.spacedBy(CellSpacing)) {
                Row(horizontalArrangement = Arrangement.spacedBy(CellSpacing)) { cell(0); cell(1) }
                Row(horizontalArrangement = Arrangement.spacedBy(CellSpacing)) { cell(2); cell(3) }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FocalGridCell(
    visual: FocalVisual,
    slot: FocalMediaSlot,
    isSolo: Boolean,
    callbacks: BubbleCallbacks,
    accent: Color,
) {
    val haptics = rememberMeeshyHaptics()
    val media = visual.media
    var isRevealed by remember(visual.attachmentId) { mutableStateOf(false) }
    val messageRevealed = LocalFocalMessageRevealed.current
    val protection = FocalMediaProtection.state(media, isRevealed, messageRevealed)
    val layer = FocalCellVeil.mediaLayer(protection, Build.VERSION.SDK_INT)
    val isProtectedMedia = media.isBlurred || media.isViewOnce

    // La révélation d'une case a une FIN : sans toucher, le flou revient après la durée de visibilité.
    LaunchedEffect(isRevealed) {
        if (isRevealed && media.isBlurred && !media.isViewOnce) {
            delay((BlurRevealLifecycle.defaultRevealDurationSeconds * 1000).toLong())
            isRevealed = false
        }
    }

    val open: (() -> Unit)? = when (visual) {
        is FocalVisual.Photo -> callbacks.onImageClick?.let { click -> { click(visual.imageIndex) } }
        is FocalVisual.Clip -> visual.file?.takeIf { it.opensOnTap }?.let { file -> callbacks.onFileClick?.let { click -> { click(file) } } }
    }
    // L'appui long ne retombe jamais sur le toucher : il aperçoit la pièce seule quand l'hôte l'offre, sinon il
    // ouvre le menu du message (iOS : l'appui long d'un média n'ouvre jamais le plein écran).
    val onLongTap: (() -> Unit)? = when (visual) {
        is FocalVisual.Photo -> callbacks.onImageLongClick?.let { long -> { long(visual.imageIndex) } }
        is FocalVisual.Clip -> null
    } ?: callbacks.onLongPress
    val onTap: () -> Unit = {
        when (val action = FocalMediaProtection.tap(media, isRevealed, messageRevealed)) {
            FocalCellTap.Reveal -> {
                haptics.medium()
                isRevealed = true
            }
            is FocalCellTap.OpenFullscreen -> {
                if (protection is FocalMediaProtectionState.Blurred) haptics.medium()
                if (action.reblurs) isRevealed = false
                open?.invoke()
            }
        }
    }
    val canReact = AttachmentReactionOffer.offersReaction(isSolo, isProtected = isProtectedMedia, hasHandler = callbacks.onReactToAttachment != null)
    val onDoubleTap = callbacks.onReactToAttachment?.takeIf { canReact }
    val label = describe(visual, protection)
    val clipFile = (visual as? FocalVisual.Clip)?.file
    val transfers = LocalBubbleFileTransfers.current
    val clipBadge = clipFile?.let { file -> rememberVideoAutoDownloadBadge(file, remember(file, transfers) { transfers.badgeOf(file) }) }
        ?: PieceBadge.None
    val showsBadges = FocalMediaGridLayout.showsCellBadges(slot)
    val lastVeil = remember(visual.attachmentId) { FocalVeilMemory() }
    if (protection is FocalMediaProtectionState.Blurred) lastVeil.shown = protection

    Box(
        modifier = Modifier
            .size(slot.width.dp, slot.height.dp)
            .clip(RoundedCornerShape(FocalCellRadius))
            .background(Color.Black)
            .let { base ->
                if (onDoubleTap == null) {
                    // Une case ordinaire que l'hôte n'ouvre pas reste inerte au toucher ; une case voilée répond toujours.
                    val tap = onTap.takeIf { open != null || isProtectedMedia }
                    when {
                        onLongTap != null -> base.combinedClickable(onClick = tap ?: {}, onLongClick = onLongTap)
                        tap != null -> base.clickable(onClick = tap)
                        else -> base
                    }
                } else {
                    // Le simple tap n'attend la désambiguïsation que sur une case qui offre réellement la réaction.
                    base.combinedClickable(
                        onClick = onTap,
                        onLongClick = onLongTap,
                        onDoubleClick = {
                            haptics.medium()
                            onDoubleTap(visual.attachmentId)
                        },
                    )
                }
            }
            .semantics(mergeDescendants = true) {
                role = Role.Button
                contentDescription = label
            },
    ) {
        when (layer) {
            FocalCellMediaLayer.Clear -> FocalCellMedia(visual, slot.width, Modifier.fillMaxSize(), isSolo)
            is FocalCellMediaLayer.Blurred -> FocalCellMedia(
                visual,
                slot.width,
                isSolo = isSolo,
                modifier = Modifier
                    .fillMaxSize()
                    .blur(layer.radiusDp.dp)
                    .graphicsLayer { alpha = BlurVeil.contentAlpha(android.os.Build.VERSION.SDK_INT, concealed = true) }
                    .clearAndSetSemantics {},
            )
            FocalCellMediaLayer.Absent -> Unit
        }
        AnimatedVisibility(
            visible = protection is FocalMediaProtectionState.Blurred,
            enter = meeshyReducedFadeIn(),
            exit = meeshyReducedFadeOut(),
        ) {
            lastVeil.shown?.let { FocalCellVeilOverlay(it) }
        }
        if (visual is FocalVisual.Photo && protection == FocalMediaProtectionState.None) {
            PieceUploadOverlay(visual.attachmentId)
        }
        if (visual is FocalVisual.Clip && protection == FocalMediaProtectionState.None && showsBadges) {
            VideoStateBadge(
                video = visual.video,
                badge = clipBadge,
                size = if (FocalMediaGridLayout.usesCompactPlayDisc(slot)) MeeshyGlassButtonSize.S36 else MeeshyGlassButtonSize.S44,
            )
            if (accent != Color.Unspecified) {
                MediaConsumptionProgressBar(
                    accent = accent,
                    modifier = Modifier.align(Alignment.BottomCenter),
                    served = visual.video.servedConsumption,
                    totalDurationSeconds = (visual.video.durationSeconds ?: 0).toDouble(),
                )
            }
            FocalClipDuration(visual.video, Modifier.align(Alignment.TopEnd))
        }
        if (FocalMediaProtection.showsViewOnceBadge(media)) FocalViewCountBadge(media.viewOnceCount, Modifier.align(Alignment.TopEnd))
        if (visual is FocalVisual.Photo && protection == FocalMediaProtectionState.None && showsBadges) {
            visual.image.reactionLabel?.let { FocalReactionsBadge(it, Modifier.align(Alignment.BottomStart)) }
        }
        if (slot.overflowCount > 0) FocalOverflowLabel(slot.overflowCount)
    }
}

/** Le dernier voile montré : il garde son libellé pendant que le fondu de sortie l'efface. */
private class FocalVeilMemory {
    var shown: FocalMediaProtectionState.Blurred? = null
}

private val FocalCellRadius: Dp = FocalMetrics.Media.RADIUS.toFloat().dp

@Composable
private fun describe(visual: FocalVisual, protection: FocalMediaProtectionState): String = when (protection) {
    is FocalMediaProtectionState.Blurred ->
        stringResource(if (protection.isViewOnce) R.string.bubble_media_a11y_view_once else R.string.bubble_media_a11y_masked)
    FocalMediaProtectionState.None -> when (visual) {
        is FocalVisual.Photo -> bubbleImageContentDescription(visual.image, stringResource(R.string.bubble_image_description))
        is FocalVisual.Clip -> stringResource(R.string.bubble_file_open)
    }
}

@Composable
private fun FocalCellMedia(visual: FocalVisual, widthDp: Float, modifier: Modifier, isSolo: Boolean = false) {
    when (visual) {
        is FocalVisual.Photo -> {
            val widthPx = ImageRequestSizing.widthPx(widthDp, LocalDensity.current.density)
            BubblePolicyImage(
                image = remember(visual.image, widthPx) { visual.image.tileAt(widthPx) },
                fallbackUrl = visual.image.thumbnailUrl,
                sizeBytes = if (visual.image.thumbnailUrl != null) null else visual.image.sizeBytes,
                contentDescription = "",
                modifier = modifier,
                thumbHash = visual.image.thumbHash,
                contentScale = if (isSolo) ContentScale.Fit else ContentScale.Crop,
            )
        }
        is FocalVisual.Clip -> Box(modifier) { VideoPoster(visual.video) }
    }
}

/** Le voile d'une case protégée : l'œil barré, « Voir une fois » ou « Contenu masqué », puis « Toucher pour voir ». */
@Composable
private fun FocalCellVeilOverlay(state: FocalMediaProtectionState.Blurred) {
    val label = when (FocalCellVeil.label(state)) {
        FocalCellLabel.ViewOnce -> stringResource(R.string.bubble_blur_view_once)
        FocalCellLabel.Masked -> stringResource(R.string.bubble_media_masked)
    }
    Box(
        modifier = Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.5f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
            Icon(MeeshyIcons.EyeOffFilled, contentDescription = null, tint = Color.White, modifier = Modifier.size(24.dp))
            Text(label, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            Text(stringResource(R.string.bubble_media_tap_to_view), color = Color.White.copy(alpha = 0.7f), fontSize = 10.sp)
        }
    }
}

@Composable
private fun FocalClipDuration(video: BubbleVideo, modifier: Modifier) {
    val duration = formatMediaDuration(video.durationSeconds?.toDouble()) ?: return
    Text(
        text = duration,
        color = MeeshyMediaChromeColors.OnMedia,
        fontSize = 11.sp,
        modifier = modifier.padding(MeeshySpacing.xs)
            .background(MeeshyMediaChromeColors.Scrim, CircleShape)
            .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
    )
}

@Composable
private fun FocalViewCountBadge(count: Int, modifier: Modifier) {
    Text(
        text = "👁 $count",
        color = Color.White,
        fontSize = 11.sp,
        modifier = modifier.padding(MeeshySpacing.xs)
            .background(Color.Black.copy(alpha = 0.55f), CircleShape)
            .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
    )
}

@Composable
private fun FocalReactionsBadge(label: String, modifier: Modifier) {
    Text(
        text = label,
        color = Color.White,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
        modifier = modifier.padding(MeeshySpacing.xs)
            .background(Color.Black.copy(alpha = 0.45f), CircleShape)
            .padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

@Composable
private fun FocalOverflowLabel(count: Int) {
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
        Text("+$count", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
    }
}
