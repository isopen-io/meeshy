package me.meeshy.ui.component.kit

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette

/**
 * **Ce qu'on VOIT d'une rangée libellée** : le glyphe dans un carré de 44, le mot, et le fond (blanc plein à encre sombre
 * quand elle est allumée, un voile à l'appui et au survol). C'est aussi le libellé d'un menu qui s'habille en rangée.
 *
 * Atome opaque : ni action, ni nom accessible, ni haptique. Le glyphe est figé dans sa case (la taille de police du système
 * ne le touche pas) ; le mot passe à deux lignes aux grandes polices et la rangée grandit. L'appui et le survol viennent
 * de [interactionSource] ou d'un état [pressed] figé (le catalogue) ; ils se jouent en phase de dessin. Le fond et l'encre
 * se fondent en 200 ms quand la rangée s'allume (immédiat sous « réduire les animations »).
 *
 * Pendant iOS : `MeeshyEdgeRailRowFace`.
 */
@Composable
public fun MeeshyEdgeRailRowFace(
    item: MeeshyEdgeRailItem,
    modifier: Modifier = Modifier,
    width: MeeshyEdgeRailWidth = MeeshyEdgeRailWidth.Regular,
    interactionSource: InteractionSource? = null,
    pressed: Boolean? = null,
) {
    val reduceMotion = LocalReduceMotion.current
    val lit = item.isLit
    val tint: AnimationSpec<Float> = if (reduceMotion) snap() else tween(durationMillis = MeeshyEdgeRailsRecipe.ROW_TINT_MILLIS)
    val inkSpec: AnimationSpec<Color> = if (reduceMotion) snap() else tween(durationMillis = MeeshyEdgeRailsRecipe.ROW_TINT_MILLIS)
    val restFill = animateFloatAsState(
        targetValue = if (lit) MeeshyGlassButtonRecipe.REST_FILL_OPACITY else 0f,
        animationSpec = tint,
        label = "meeshyEdgeRailRowFill",
    )
    val ink = animateColorAsState(targetValue = rowInk(item), animationSpec = inkSpec, label = "meeshyEdgeRailRowInk")
    val sourcePressed: State<Boolean>? = interactionSource?.collectIsPressedAsState()
    val sourceHovered: State<Boolean>? = interactionSource?.collectIsHoveredAsState()
    val sourceFocused: State<Boolean>? = interactionSource?.collectIsFocusedAsState()
    val fontScale = LocalDensity.current.fontScale
    val lines = MeeshyEdgeRailsRecipe.wordLines(width, fontScale)
    val radius = MeeshyEdgeRailsRecipe.rowRadius.dp
    val opacity = when {
        !item.isEnabled -> MeeshyEdgeRailsRecipe.DISABLED_OPACITY
        item.isDimmed -> MeeshyEdgeRailsRecipe.ITEM_DIMMED_OPACITY
        else -> 1f
    }

    Row(
        modifier = modifier
            .alpha(opacity)
            .heightIn(min = MeeshyEdgeRailsRecipe.rowHeight.dp)
            .drawBehind {
                val isPressed = pressed ?: sourcePressed?.value ?: false
                val isHovered = sourceHovered?.value ?: false
                val fill = when {
                    isPressed -> if (lit) MeeshyGlassButtonRecipe.PRESSED_ACTIVE_FILL_OPACITY else MeeshyGlassButtonRecipe.SOFT_PRESSED_OPACITY
                    isHovered && !lit -> MeeshyGlassButtonRecipe.SOFT_REST_OPACITY
                    else -> restFill.value
                }
                if (fill > 0f) {
                    drawRoundRect(MeeshyMediaChromeColors.OnMedia.copy(alpha = fill), cornerRadius = CornerRadius(radius.toPx()))
                }
                if (sourceFocused?.value == true) {
                    val ring = MeeshyGlassButtonRecipe.FOCUS_RING_WIDTH_DP.dp.toPx()
                    drawRoundRect(
                        MeeshyMediaChromeColors.OnMedia,
                        cornerRadius = CornerRadius(radius.toPx()),
                        style = Stroke(width = ring),
                    )
                }
            }
            .padding(end = MeeshyEdgeRailsRecipe.trailingInset.dp),
        horizontalArrangement = Arrangement.spacedBy(MeeshyEdgeRailsRecipe.glyphGap(width).dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CompositionLocalProvider(LocalContentColor provides ink.value) {
            Box(
                Modifier.size(MeeshyEdgeRailsRecipe.glyphSide.dp).clearAndSetSemantics { },
                contentAlignment = Alignment.Center,
            ) { EdgeRailGlyphContent(item.glyph, MeeshyEdgeRailsRecipe.glyphSize.dp) }
            Text(
                text = item.displayTitle,
                fontSize = MeeshyEdgeRailsRecipe.wordSize(width).sp,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Start,
                maxLines = lines,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** L'encre d'une rangée : sombre sur le fond blanc de l'allumée, rouge doux pour Retirer, blanche sinon. */
private fun rowInk(item: MeeshyEdgeRailItem): Color = when {
    item.isLit -> MeeshyPalette.Indigo950
    item.role == MeeshyEdgeRailRole.Destructive -> MeeshyPalette.ErrorSoft
    else -> MeeshyMediaChromeColors.OnMedia
}

/** Le glyphe d'une rangée ou d'un disque : une icône à la taille de la recette, ou un court texte figé à la même taille. */
@Composable
internal fun EdgeRailGlyphContent(glyph: MeeshyEdgeRailGlyph, size: Dp) {
    when (glyph) {
        is MeeshyEdgeRailGlyph.Icon -> Icon(imageVector = glyph.vector, contentDescription = null, modifier = Modifier.size(size))
        is MeeshyEdgeRailGlyph.Text -> {
            val frozen = with(LocalDensity.current) { size.toSp() }
            Text(text = glyph.text, fontSize = frozen, fontWeight = FontWeight.SemiBold)
        }
    }
}

/**
 * Une rangée libellée qui se touche : sa face, son nom accessible, son appui long (0,5 s, seulement avec `longPressLabel`,
 * le toucher qui le suit est avalé par le geste) et les impacts du site unique. [servesTouch] faux : la rangée est
 * dessinée mais inerte, ni lue ni focalisable, et laisse passer le toucher.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun EdgeRailLabeledRow(
    item: MeeshyEdgeRailItem,
    width: MeeshyEdgeRailWidth,
    servesTouch: Boolean,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
    modifier: Modifier = Modifier,
) {
    if (!servesTouch) {
        MeeshyEdgeRailRowFace(item = item, width = width, modifier = modifier.fillMaxWidth().clearAndSetSemantics { })
        return
    }
    val source = remember { MutableInteractionSource() }
    val play = rememberEdgeRailPlayer()
    val hasLongPress = item.longPressLabel != null && onLongPress != null
    val id = item.id
    val isEnabled = item.isEnabled
    val activate: () -> Unit = { MeeshyEdgeRailsTrigger.tap(isEnabled, play) { onAction(id) } }
    val fireLongPress: () -> Unit = { if (onLongPress != null) MeeshyEdgeRailsTrigger.longPress(isEnabled, play) { onLongPress(id) } }
    val gesture = if (hasLongPress) {
        Modifier.combinedClickable(
            interactionSource = source,
            indication = null,
            enabled = isEnabled,
            onClickLabel = item.hint,
            role = Role.Button,
            onLongClickLabel = MeeshyGlassButtonAccessibilityState.longPressActionName(item.longPressLabel, item.label),
            onLongClick = fireLongPress,
            onClick = activate,
        )
    } else {
        Modifier.clickable(
            interactionSource = source,
            indication = null,
            enabled = isEnabled,
            onClickLabel = item.hint,
            role = Role.Button,
            onClick = activate,
        )
    }
    val announced = Modifier.semantics(mergeDescendants = true) {
        contentDescription = item.accessibilityName
        item.accessibilityValue?.let { stateDescription = it }
        if (item.isLit) selected = true
    }
    LongPressConfiguration(isOn = hasLongPress) {
        Box(modifier.fillMaxWidth().hoverable(source, enabled = isEnabled).then(gesture).then(announced)) {
            Box(Modifier.clearAndSetSemantics { }) {
                MeeshyEdgeRailRowFace(item = item, width = width, interactionSource = source, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}
