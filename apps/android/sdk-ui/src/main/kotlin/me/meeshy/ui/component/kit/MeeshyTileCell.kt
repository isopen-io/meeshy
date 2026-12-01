package me.meeshy.ui.component.kit

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Ce que toutes les cellules d'une bande partagent : une valeur, pour que la bande, la grille et le carrousel construisent
 * leurs cellules de la même façon.
 */
@Immutable
internal data class MeeshyTileConfiguration(
    val tileWidth: Dp,
    val tileHeight: Dp,
    /** Le nom sous chaque vignette : jamais en carrousel, qui le lit sous la bande. */
    val namesOnTile: Boolean,
    val selectionStyle: MeeshyTileSelectionStyle,
    val surface: MeeshyTileSurface,
    /** Faux : la bande entière est désactivée (annoncée, non activable, à 40 %). */
    val enabled: Boolean,
    /** La cellule d'une grille : l'aperçu prend la largeur de sa colonne. */
    val fillsWidth: Boolean,
) {
    /** Ce que la cellule occupe : la cible tactile de 48 dp tient DANS la bande, donc une vignette plus étroite occupe quand même 48. */
    val footprintWidth: Dp get() = maxOf(tileWidth, MeeshyControlSize.minTouchTarget)
}

/**
 * L'aperçu de l'hôte, derrière une RÉFÉRENCE que les cellules ne comparent pas : l'hôte garde sa fermeture stable et signale
 * un aperçu neuf par [MeeshyTile.previewVersion]. Le champ n'est pas un état : changer la fermeture ne recompose personne.
 */
@Stable
internal class MeeshyTilePreviews<T>(var preview: @Composable (MeeshyTile<T>, MeeshyTileState) -> Unit)

/**
 * **Une vignette touchable** (K19) : son aperçu rogné à sa forme, le cercle ou le fond plein de la courante, le nom dessous,
 * son geste, son rôle. Rien n'est posé en verre : un voile plat, jamais de flou ni de liseré.
 *
 * Elle ne se recompose que si l'une de ses VALEURS change : la vignette, son état courant, la tenue de la bande. Tout ce qui
 * bouge sous le doigt (appui, survol, focus) et le fondu du cercle se jouent en phase de dessin ; seule la courante qui
 * change recompose les deux vignettes concernées. [onActivate] reçoit la vignette touchée : la loi du toucher et l'haptique
 * vivent dans la bande, qui garde la sélection à jour sans la passer aux cellules.
 */
@Composable
internal fun <T> MeeshyTileCell(
    tile: MeeshyTile<T>,
    isSelected: Boolean,
    isNeighbour: Boolean,
    forcedPressed: Boolean,
    configuration: MeeshyTileConfiguration,
    previews: MeeshyTilePreviews<T>,
    onActivate: (MeeshyTile<T>) -> Unit,
    modifier: Modifier = Modifier,
    gestures: MeeshyTileCurrentGestures? = null,
    announcesChoice: Boolean = true,
) {
    val isEnabled = configuration.enabled && tile.isEnabled
    val reduceMotion = LocalReduceMotion.current
    val themeInk = MeeshyTheme.tokens.textPrimary
    val themeInverse = MeeshyTheme.tokens.backgroundPrimary
    val surface = configuration.surface
    val style = configuration.selectionStyle
    val rest = remember(surface, style, isSelected, isEnabled) { MeeshyTileRecipe.resolve(surface, style, isSelected, isEnabled = isEnabled) }
    val responding = remember(surface, style, isSelected, isEnabled) {
        MeeshyTileRecipe.resolve(surface, style, isSelected, isPressed = true, isEnabled = isEnabled)
    }
    val ink = rest.toneColor(themeInk)
    val fillInk = rest.fillInkColor(themeInverse)

    val source = remember { MutableInteractionSource() }
    val isPressed = source.collectIsPressedAsState()
    val isHovered = source.collectIsHoveredAsState()
    val isFocused = source.collectIsFocusedAsState()

    val fade: AnimationSpec<Float> = if (reduceMotion) snap() else tween(durationMillis = MeeshyTileRecipe.RING_FADE_MILLIS)
    val ringAlpha = animateFloatAsState(rest.ringOpacity, fade, label = "meeshyTileRing")
    val fillAlpha = animateFloatAsState(rest.fillOpacity, fade, label = "meeshyTileFill")
    val neighbour = animateFloatAsState(
        targetValue = if (isNeighbour) 1f else 0f,
        animationSpec = if (reduceMotion) snap() else tween(durationMillis = MeeshyTileRecipe.NEIGHBOUR_FADE_MILLIS),
        label = "meeshyTileNeighbour",
    )

    val shape = remember(style) { RoundedCornerShape(if (style == MeeshyTileSelectionStyle.Fill) MeeshyTileMetrics.FILL_RADIUS else MeeshyTileMetrics.RADIUS) }
    val radius = if (style == MeeshyTileSelectionStyle.Fill) MeeshyTileMetrics.FILL_RADIUS else MeeshyTileMetrics.RADIUS
    val state = remember(isSelected, isEnabled) { MeeshyTileState(isSelected, isEnabled) }
    val hosted = gestures?.takeIf { isSelected }

    val gesture = Modifier.clickable(
        interactionSource = source,
        indication = null,
        enabled = isEnabled,
        onClickLabel = tile.hint,
        role = if (announcesChoice) Role.RadioButton else null,
        onClick = { onActivate(tile) },
    )
    val announced = Modifier.semantics(mergeDescendants = true) {
        contentDescription = tile.name
        if (announcesChoice) selected = isSelected
        if (hosted != null) customActions = gestureActions(hosted)
    }

    Box(
        modifier = modifier
            .defaultMinSize(minWidth = MeeshyControlSize.minTouchTarget, minHeight = MeeshyControlSize.minTouchTarget)
            .then(gesture)
            .then(announced)
            .then(if (hosted != null) Modifier.hostGestures(hosted) else Modifier),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier.graphicsLayer {
                val live = if (rest.respondsToTouch && (forcedPressed || isPressed.value || isHovered.value)) responding.opacity else rest.opacity
                val dim = neighbour.value
                alpha = live * (1f + (MeeshyTileRecipe.NEIGHBOUR_OPACITY - 1f) * dim)
                val scale = 1f + (MeeshyTileRecipe.NEIGHBOUR_SCALE - 1f) * dim
                scaleX = scale
                scaleY = scale
            },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshyTileMetrics.NAME_GAP),
        ) {
            Box(
                modifier = visualSize(configuration)
                    .drawBehind {
                        val live = maxOf(ringAlpha.value, if (isFocused.value) 1f else 0f)
                        if (live > 0f) {
                            val line = MeeshyTileMetrics.RING_LINE.toPx()
                            val centre = MeeshyTileMetrics.RING_GAP.toPx() + line / 2f
                            drawRoundRect(
                                color = ink.copy(alpha = live),
                                topLeft = Offset(-centre, -centre),
                                size = Size(size.width + 2f * centre, size.height + 2f * centre),
                                cornerRadius = CornerRadius(radius.toPx() + centre),
                                style = Stroke(width = line),
                            )
                        }
                    }
                    .clip(shape)
                    .drawBehind { if (fillAlpha.value > 0f) drawRect(ink.copy(alpha = fillAlpha.value)) }
                    .clearAndSetSemantics { },
                contentAlignment = Alignment.Center,
            ) {
                tile.placeholderIcon?.let { icon ->
                    Box(Modifier.fillMaxSize().background(ink.copy(alpha = MeeshyTileRecipe.PLACEHOLDER_VEIL)), contentAlignment = Alignment.Center) {
                        Icon(imageVector = icon, contentDescription = null, tint = fillInk ?: ink, modifier = Modifier.size(MeeshyIconSize.xl))
                    }
                }
                previews.preview(tile, state)
            }
            if (configuration.namesOnTile && tile.title.isNotEmpty()) {
                Text(
                    text = tile.title,
                    color = ink,
                    fontSize = MeeshyFontSize.footnote,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center,
                    maxLines = MeeshyTileMetrics.NAME_MAX_LINES,
                    overflow = TextOverflow.Ellipsis,
                    modifier = captionWidth(configuration).clearAndSetSemantics { },
                )
            }
            val subtitle = tile.shownSubtitle
            if (configuration.namesOnTile && subtitle != null) {
                Text(
                    text = subtitle,
                    color = ink.copy(alpha = MeeshyTileMetrics.SUBTITLE_OPACITY),
                    fontSize = MeeshyFontSize.caption,
                    fontWeight = FontWeight.Medium,
                    textAlign = TextAlign.Center,
                    maxLines = MeeshyTileMetrics.SUBTITLE_MAX_LINES,
                    overflow = TextOverflow.Ellipsis,
                    modifier = captionWidth(configuration).clearAndSetSemantics { },
                )
            }
        }
    }
}

private fun visualSize(configuration: MeeshyTileConfiguration): Modifier =
    if (configuration.fillsWidth) {
        Modifier.fillMaxWidth().aspectRatio(configuration.tileWidth.value / configuration.tileHeight.value)
    } else {
        Modifier.size(configuration.tileWidth, configuration.tileHeight)
    }

private fun captionWidth(configuration: MeeshyTileConfiguration): Modifier =
    if (configuration.fillsWidth) Modifier.fillMaxWidth() else Modifier.width(configuration.tileWidth)

/** Les actions du lecteur d'écran : celles que l'hôte a nommées, et seulement elles. Le maintien se lance (`Began`) ; l'hôte l'arrête de son geste. */
internal fun gestureActions(gestures: MeeshyTileCurrentGestures): List<CustomAccessibilityAction> = buildList {
    val doubleTap = gestures.onDoubleTap
    if (doubleTap != null && gestures.doubleTapName.isNotEmpty()) add(CustomAccessibilityAction(gestures.doubleTapName) { doubleTap(); true })
    val hold = gestures.onHold
    if (hold != null && gestures.holdName.isNotEmpty()) add(CustomAccessibilityAction(gestures.holdName) { hold(MeeshyTileHoldPhase.Began); true })
}

/**
 * Deux tapes et un maintien sur la courante. Sans geste de l'hôte, rien n'est posé : un toucher sur une voisine ne patiente
 * jamais.
 */
internal fun Modifier.hostGestures(gestures: MeeshyTileCurrentGestures): Modifier = this
    .pointerInput(gestures) { detectTapGestures(onDoubleTap = { gestures.onDoubleTap?.invoke() }) }
    .pointerInput(gestures) {
        var travelled = Offset.Zero
        detectDragGesturesAfterLongPress(
            onDragStart = {
                travelled = Offset.Zero
                gestures.onHold?.invoke(MeeshyTileHoldPhase.Began)
            },
            onDrag = { change, delta ->
                change.consume()
                travelled += delta
                gestures.onHold?.invoke(MeeshyTileHoldPhase.Moved(travelled))
            },
            onDragEnd = { gestures.onHold?.invoke(MeeshyTileHoldPhase.Ended) },
            onDragCancel = { gestures.onHold?.invoke(MeeshyTileHoldPhase.Ended) },
        )
    }
