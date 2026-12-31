package me.meeshy.app.stories

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Comment
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import coil.compose.AsyncImage
import coil.imageLoader
import coil.request.ImageRequest
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import me.meeshy.feature.stories.R
import me.meeshy.sdk.model.StoryBackgroundValue
import me.meeshy.sdk.model.StorySlideDuration
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.sdk.model.scene.SceneOpening
import me.meeshy.sdk.model.scene.StoryTextBackground
import me.meeshy.ui.sticker.StickerTemplateArtwork
import me.meeshy.ui.component.EmojiFullPicker
import me.meeshy.ui.component.EmojiQuickStrip
import me.meeshy.ui.component.media.rememberThumbHashPainter
import me.meeshy.ui.component.video.ReelVideoSurface
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.story.SceneReading
import me.meeshy.ui.story.canvas.SceneLookChain
import me.meeshy.ui.story.canvas.SceneTemplateArtwork
import me.meeshy.ui.story.canvas.rememberSceneContentFace
import me.meeshy.ui.story.countsPublication
import me.meeshy.ui.story.sceneOpening
import me.meeshy.ui.theme.hexColor
import me.meeshy.sdk.model.scene.ForegroundMediaFrame

/** L'arrondi d'un média de premier plan, en fraction de son petit côté — `StoryMediaLayer.cornerRadiusFraction` (iOS). */
internal const val FOREGROUND_CORNER_FRACTION = 0.06f

/**
 * A foreground video/image layer positioned at [StoryForegroundMediaView.x]/[y]
 * (canvas-normalised, 0..1) as its center anchor, framed by [ForegroundMediaFrame] (the iOS
 * `baseMediaDesignSize` envelope, the one the composer paints) scaled by the object's own
 * `scale`, tilted by its [StoryForegroundMediaView.rotation] and filled like iOS. The [playheadSeconds] clock
 * drives keyframe animation via the pure [StoryForegroundMediaView.animated]:
 * position/scale/opacity follow the clip's keyframes for the current instant, or
 * hold their static base when the clip has none. Inter-slide transitions are still
 * not applied in this projection.
 */
@Composable
internal fun StoryForegroundLayer(
    media: StoryForegroundMediaView,
    playheadSeconds: Float,
    playing: Boolean,
    muted: Boolean,
    modifier: Modifier = Modifier,
    rewindWhenInactive: Boolean = false,
    onAudioFocusLost: () -> Unit = {},
    onAudioFocusGained: () -> Unit = {},
    onAudioFocusLostForGood: () -> Unit = {},
    players: Boolean = true,
    holdsAudioFocus: Boolean = true,
    looks: StorySceneMediaLooks? = null,
) {
    if (media.isVideo && !players && restingPosterKind(media.posterUrl, media.thumbHash) == RestingPosterKind.NONE) return
    val animated = media.animated(playheadSeconds)
    val layered = animated.layered
    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val frame = ForegroundMediaFrame.renderedSize(
            aspectRatio = animated.aspectRatio,
            scale = layered.layout,
            canvasWidth = maxWidth.value.toDouble(),
        )
        val targetWidth = frame.width.toFloat().dp
        val targetHeight = frame.height.toFloat().dp
        val offsetX = maxWidth * animated.x.toFloat() - targetWidth / 2
        val offsetY = maxHeight * animated.y.toFloat() - targetHeight / 2
        val layerModifier = Modifier
            .wrapContentSize(Alignment.TopStart, unbounded = true)
            .offset(x = offsetX, y = offsetY)
            .size(targetWidth, targetHeight)
            .graphicsLayer {
                rotationZ = media.rotation.toFloat()
                scaleX = layered.layerFloat
                scaleY = layered.layerFloat
            }
            .clip(RoundedCornerShape(minOf(targetWidth, targetHeight) * FOREGROUND_CORNER_FRACTION))
            .alpha(animated.opacity.toFloat().coerceIn(0f, 1f))
        if (media.isVideo && !players) {
            StoryRestingPoster(
                posterUrl = media.posterUrl,
                thumbHash = media.thumbHash,
                lookRecipe = media.lookRecipe,
                modifier = layerModifier,
            )
        } else if (media.isVideo) {
            ReelVideoSurface(
                mediaUrl = media.url,
                isActive = playing,
                rewindWhenInactive = rewindWhenInactive,
                muted = muted,
                modifier = layerModifier,
                sourceStartMs = media.sourceWindow?.startMs,
                sourceEndMs = media.sourceWindow?.endMs,
                onAudioFocusLost = onAudioFocusLost,
                onAudioFocusGained = onAudioFocusGained,
                onAudioFocusLostForGood = onAudioFocusLostForGood,
                holdsAudioFocus = holdsAudioFocus,
                textured = true,
                effects = rememberSceneVideoEffects(media.url, media.posterUrl, looks),
            )
        } else {
            Box(layerModifier) {
                AsyncImage(
                    model = rememberSceneMediaModel(media.url, looks),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    colorFilter = SceneLookChain.colorFilter(media.lookRecipe),
                    modifier = Modifier.croppedSource(media.crop),
                )
            }
        }
    }
}

/**
 * A text overlay positioned at [StoryTextObjectView.x]/[y] (canvas-normalised, 0..1)
 * as its center anchor. The [playheadSeconds] clock drives the pure
 * [StoryTextObjectView.animated]: position follows the object's keyframes and opacity
 * ramps through its fadeIn/fadeOut envelope for the current instant, or holds its
 * static base when the object authored neither. The Prisme-resolved [text] renders in
 * the authored [colorHex]/[align]; wire `fontSize` is a 1080-referential design unit
 * (× the object's `scale`) mapped onto the real canvas width, and [rotation] tilts the
 * glyphs about their own center — iOS `fontSize × scale` parity. Under a [reading]
 * that opens, a mention leads to the profile of the person it names (#26805); any other text stays inert.
 */
@Composable
internal fun StoryTextObjectLayer(
    textObject: StoryTextObjectView,
    playheadSeconds: Float,
    modifier: Modifier = Modifier,
    reading: SceneReading? = null,
) {
    val animated = textObject.animated(playheadSeconds)
    val opening = remember(textObject.text, textObject.referenceUserId) { SceneOpening.of(textObject.text, textObject.referenceUserId) }
    var textSize by remember { mutableStateOf(IntSize.Zero) }
    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val density = LocalDensity.current
        val centerXpx = with(density) { (maxWidth * animated.x.toFloat()).toPx() }
        val centerYpx = with(density) { (maxHeight * animated.y.toFloat()).toPx() }
        val canvasWidthPx = with(density) { maxWidth.toPx() }
        val color = animated.colorHex
            ?.let { runCatching { hexColor(it) }.getOrNull() }
            ?: MeeshyPalette.White
        val textAlign = when (animated.align) {
            "left" -> TextAlign.Start
            "right" -> TextAlign.End
            else -> TextAlign.Center
        }
        val fontSizePx = animated.fontPx(canvasWidthPx)
        val typography = animated.style.typography()
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                // iOS mesure le texte à 88 % de la scène de 1080 puis agrandit le calque par transform : la largeur
                // de mesure suit l'échelle de l'objet, pas les contraintes de l'écran ; la scène rogne (#13582, #14298).
                .wrapContentSize(Alignment.TopStart, unbounded = true)
                .onSizeChanged { textSize = it }
                .offset {
                    IntOffset(
                        (centerXpx - textSize.width / 2f).roundToInt(),
                        (centerYpx - textSize.height / 2f).roundToInt(),
                    )
                }
                .graphicsLayer {
                    rotationZ = animated.rotation.toFloat()
                    scaleX = animated.layered.layerFloat
                    scaleY = animated.layered.layerFloat
                }
                .alpha(animated.opacity.toFloat().coerceIn(0f, 1f))
                .then(if (opening != null && reading?.opens == true) Modifier.sceneOpening(opening, reading.openings) else Modifier),
        ) {
          FramedTextBox(
            background = animated.background,
            frame = animated.frame,
            pxPerDesign = animated.framePxPerDesign(canvasWidthPx),
            glyphStyle = TextStyle(
                fontSize = with(density) { fontSizePx.toSp() },
                fontWeight = FontWeight(typography.fontWeight),
                fontStyle = if (typography.italic) FontStyle.Italic else FontStyle.Normal,
                fontFamily = typography.family.toFontFamily(),
                letterSpacing = typography.letterSpacingEm.em,
            ),
          ) {
            val outline = animated.outline
            if (outline.isVisible) {
                // The author's glyph outline, stroked beneath the fill at the composer's
                // thickness (#12324) — the composer draws the same underlay.
                Text(
                    text = animated.text,
                    color = hexColor(outline.color.orEmpty(), color),
                    textAlign = textAlign,
                    fontWeight = FontWeight(typography.fontWeight),
                    fontStyle = if (typography.italic) FontStyle.Italic else FontStyle.Normal,
                    fontFamily = typography.family.toFontFamily(),
                    letterSpacing = typography.letterSpacingEm.em,
                    fontSize = with(density) { fontSizePx.toSp() },
                    style = LocalTextStyle.current.copy(drawStyle = Stroke(width = animated.outlinePx(canvasWidthPx))),
                )
            }
            Text(
                text = animated.text,
                color = color,
                textAlign = textAlign,
                fontWeight = FontWeight(typography.fontWeight),
                fontStyle = if (typography.italic) FontStyle.Italic else FontStyle.Normal,
                fontFamily = typography.family.toFontFamily(),
                letterSpacing = typography.letterSpacingEm.em,
                fontSize = with(density) { fontSizePx.toSp() },
                // The EFFECT axis (#4870) — the same table as the composer preview
                // and the two other clients, at the glyphs' real pixel size.
                style = LocalTextStyle.current.copy(shadow = animated.effect.composeShadow(fontSizePx, color)),
            )
          }
        }
    }
}

/**
 * Un sticker posé par l'auteur, centré sur son point normalisé, à son côté projeté
 * ([StoryStickerView.sideFraction] de la largeur, sans plancher ni plafond : la mise en page s'arrête à quatre
 * largeurs et le calque agrandit au-delà, #14298), incliné de sa
 * rotation et fondu selon son enveloppe. Un gabarit connu se dessine ([StickerTemplateArtwork]) ; une image
 * intégrée prime sur l'emoji (iOS `StoryStickerLayer`), qui ne tient la place que tant qu'elle charge.
 *
 * Avec une [reading] qui ouvre, un lien s'ouvre et la carte d'une publication mène à elle ; toute lecture compte la carte montrée.
 */
@Composable
internal fun StoryStickerLayer(
    sticker: StoryStickerView,
    playheadSeconds: Float,
    modifier: Modifier = Modifier,
    reading: SceneReading? = null,
) {
    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val drawn = sticker.drawnSide
        val side = maxWidth * drawn.layout.toFloat()
        val density = LocalDensity.current
        Box(
            modifier = Modifier
                .wrapContentSize(Alignment.TopStart, unbounded = true)
                .offset(
                    x = maxWidth * sticker.x.toFloat() - side / 2,
                    y = maxHeight * sticker.y.toFloat() - side / 2,
                )
                .size(side)
                .graphicsLayer {
                    rotationZ = sticker.rotation.toFloat()
                    scaleX = drawn.layerFloat
                    scaleY = drawn.layerFloat
                    // Ici et non par `alpha`, qui rogne : un lien et une carte débordent du carré du sticker.
                    alpha = sticker.opacity(playheadSeconds).toFloat().coerceIn(0f, 1f)
                }
                .testTag(STORY_STICKER_TAG),
            contentAlignment = Alignment.Center,
        ) {
            if (StickerTemplateArtwork.knows(sticker.templateId)) {
                StoryTemplateSticker(sticker, side, reading)
            } else {
                StickerGlyphOrImage(sticker, with(density) { (side * StickerArtMetrics.GLYPH_FRACTION).toSp() })
            }
        }
    }
}

/** Le gabarit d'un sticker et ce qu'il ouvre ; la carte d'une publication se lit une fois, pour le dessin, le toucher et le compte. */
@Composable
private fun StoryTemplateSticker(sticker: StoryStickerView, side: Dp, reading: SceneReading?) {
    val opening = remember(sticker.templateId, sticker.slots) { SceneOpening.of(sticker.templateId, sticker.slots) }
    val face = (opening as? SceneOpening.Publication)?.let { rememberSceneContentFace(it.ref) }
    val counted = if (face != null) Modifier.countsPublication(face, reading) else Modifier
    SceneTemplateArtwork(
        templateId = sticker.templateId,
        slots = sticker.slots,
        side = side,
        modifier = if (opening != null && reading?.opens == true) counted.sceneOpening(opening, reading.openings, face) else counted,
        face = face,
    )
}

/** L'emoji tient la place tant que l'image intégrée charge, puis s'efface : jamais les deux à la fois. */
@Composable
private fun StickerGlyphOrImage(sticker: StoryStickerView, glyphSize: androidx.compose.ui.unit.TextUnit) {
    var imageShown by remember(sticker.imageUrl) { mutableStateOf(false) }
    if (sticker.emoji.isNotBlank() && !imageShown) {
        Text(text = sticker.emoji, fontSize = glyphSize, maxLines = 1)
    }
    sticker.imageUrl?.let { url ->
        AsyncImage(
            model = url,
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
            onSuccess = { imageShown = true },
        )
    }
}

/** La boîte d'un sticker du lecteur, pour les témoins qui mesurent sa taille peinte. */
internal const val STORY_STICKER_TAG = "story-sticker"
