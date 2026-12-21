package me.meeshy.ui.component.bubble

import androidx.compose.foundation.background
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import kotlin.math.min
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.reading.focal.FocalMediaGridLayout
import me.meeshy.ui.R
import me.meeshy.ui.motion.MeeshyAnimatedVisibility
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private const val MAX_GRID_IMAGES = 4
private val GRID_WIDTH = 252.dp

/**
 * The image attachments of a bubble: a single image keeps its own aspect ratio (clamped), two to
 * four images tile in a 2-column grid, and a fifth+ image collapses into a "+N" overlay on the last
 * visible cell. A null [onImageClick] leaves every cell non-interactive.
 */
@Composable
internal fun BubbleImageGrid(
    images: List<BubbleImage>,
    onImageClick: ((Int) -> Unit)?,
    accent: Color,
    modifier: Modifier = Modifier,
    onImageLongClick: ((Int) -> Unit)? = null,
) {
    val shape = RoundedCornerShape(MeeshyRadius.md)
    when {
        images.size == 1 -> {
            val image = images.first()
            val slot = FocalMediaGridLayout.soloImageSlot(image.width, image.height, GRID_WIDTH.value)
            Box(
                modifier = modifier
                    .width(slot.width.dp)
                    .aspectRatio(slot.width / slot.height)
                    .clip(shape)
                    .background(accent.copy(alpha = 0.08f))
                    .let { base ->
                        if (onImageClick == null) base
                        else base.pieceClickable(onClick = { onImageClick(0) }, onLongClick = onImageLongClick?.let { long -> { long(0) } })
                            .semantics { role = Role.Button }
                    },
            ) {
                BubblePolicyImage(
                    url = image.url,
                    fallbackUrl = image.thumbnailUrl,
                    sizeBytes = image.sizeBytes,
                    contentDescription = bubbleImageContentDescription(image, stringResource(R.string.bubble_image_description)),
                    modifier = Modifier.fillMaxSize(),
                    thumbHash = image.thumbHash,
                    contentScale = ContentScale.Fit,
                )
                PieceUploadOverlay(image.attachmentId)
                TileReactions(image.reactionLabel)
            }
        }
        else -> {
            val visible = images.take(MAX_GRID_IMAGES)
            val hiddenCount = images.size - visible.size
            BubbleImageTiles(modifier = modifier) {
                visible.forEachIndexed { imageIndex, image ->
                    BubbleImageCell(
                        image = image,
                        imageIndex = imageIndex,
                        hiddenCount = if (hiddenCount > 0 && imageIndex == visible.lastIndex) hiddenCount else 0,
                        shape = shape,
                        onImageClick = onImageClick,
                        onImageLongClick = onImageLongClick,
                        accent = accent,
                    )
                }
            }
        }
    }
}

/**
 * Two square columns, 252 dp wide at most: a bubble narrowed by its row (selection gutter, split
 * screen, a 360 dp phone) shrinks the cells instead of clipping the right column (#13376).
 */
@Composable
private fun BubbleImageTiles(modifier: Modifier, content: @Composable () -> Unit) {
    Layout(content = content, modifier = modifier) { measurables, constraints ->
        val gap = MeeshySpacing.xs.roundToPx()
        val full = GRID_WIDTH.roundToPx()
        val width = if (constraints.hasBoundedWidth) min(full, constraints.maxWidth) else full
        val cell = ((width - gap) / 2).coerceAtLeast(0)
        val placeables = measurables.map { it.measure(Constraints.fixed(cell, cell)) }
        val rows = (placeables.size + 1) / 2
        val height = (rows * cell + (rows - 1).coerceAtLeast(0) * gap)
        layout(width, height) {
            placeables.forEachIndexed { index, placeable ->
                placeable.placeRelative((index % 2) * (cell + gap), (index / 2) * (cell + gap))
            }
        }
    }
}

/** One square cell of the multi-image grid, sized by [BubbleImageTiles]; a positive [hiddenCount] overlays the "+N" badge. */
@Composable
private fun BubbleImageCell(
    image: BubbleImage,
    imageIndex: Int,
    hiddenCount: Int,
    shape: Shape,
    onImageClick: ((Int) -> Unit)?,
    onImageLongClick: ((Int) -> Unit)?,
    accent: Color,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .clip(shape)
            .background(accent.copy(alpha = 0.08f))
            .let { base ->
                if (onImageClick == null) base
                else base.pieceClickable(
                    onClick = { onImageClick(imageIndex) },
                    onLongClick = onImageLongClick?.let { long -> { long(imageIndex) } },
                ).semantics { role = Role.Button }
            },
    ) {
        BubblePolicyImage(
            url = image.thumbnailUrl ?: image.url,
            fallbackUrl = image.thumbnailUrl,
            sizeBytes = if (image.thumbnailUrl != null) null else image.sizeBytes,
            contentDescription = bubbleImageContentDescription(image, stringResource(R.string.bubble_image_description)),
            modifier = Modifier.fillMaxSize(),
            thumbHash = image.thumbHash,
        )
        PieceUploadOverlay(image.attachmentId)
        if (hiddenCount == 0) TileReactions(image.reactionLabel)
        if (hiddenCount > 0) {
            val hiddenLabel = pluralStringResource(R.plurals.bubble_hidden_images, hiddenCount, hiddenCount)
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.45f))
                    .clearAndSetSemantics { contentDescription = hiddenLabel },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "+$hiddenCount",
                    color = MeeshyPalette.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 20.sp,
                )
            }
        }
    }
}

/**
 * La pastille des réactions d'une pièce, en bas à gauche de sa tuile (#13596) : elle apparaît et disparaît avec la
 * dernière réaction reçue, sans rien déplacer — un fondu, pas un saut de mise en page. Retirée, la pastille sort avec
 * son dernier libellé, jamais vide ; réduire les animations : fondu court seul.
 */
@Composable
private fun BoxScope.TileReactions(label: String?) {
    MeeshyAnimatedVisibility(
        value = label,
        enter = fadeIn(MeeshyMotion.springDefault()) + scaleIn(MeeshyMotion.springDefault(), initialScale = TILE_REACTION_SCALE),
        exit = fadeOut(MeeshyMotion.springDefault()) + scaleOut(MeeshyMotion.springDefault(), targetScale = TILE_REACTION_SCALE),
        modifier = Modifier.align(Alignment.BottomStart).padding(MeeshySpacing.xs),
        label = "bubble-tile-reactions",
    ) { shown ->
        Text(
            text = shown,
            color = MeeshyPalette.White,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            modifier = Modifier
                .background(Color.Black.copy(alpha = 0.45f), CircleShape)
                .padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

/**
 * TalkBack description for a bubble image: the author-authored [BubbleImage.alt]
 * (#6813) when present and non-blank, else the generic localized [fallback] —
 * never a blank announcement.
 */
internal fun bubbleImageContentDescription(image: BubbleImage, fallback: String): String =
    image.alt?.takeIf { it.isNotBlank() } ?: fallback

private const val TILE_REACTION_SCALE: Float = 0.8f

/**
 * Un appui ouvre la pièce ; un appui long (quand l'hôte l'offre) l'aperçoit SEULE. Sans appui long, l'appui long
 * retombe sur le message entier comme avant : `onLongClick` nul n'est pas câblé.
 */
@OptIn(ExperimentalFoundationApi::class)
private fun Modifier.pieceClickable(onClick: () -> Unit, onLongClick: (() -> Unit)?): Modifier =
    if (onLongClick == null) clickable(onClick = onClick) else combinedClickable(onClick = onClick, onLongClick = onLongClick)
