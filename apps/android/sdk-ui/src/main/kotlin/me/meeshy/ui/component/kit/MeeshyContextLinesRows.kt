package me.meeshy.ui.component.kit

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyTheme

// region Une référence (donnée immuable, l'action reste à l'hôte)

/**
 * Une référence de la ligne : son texte, son nom dit, et son action propre (une référence ouvre SA feuille, la ligne ne
 * fait rien d'elle-même). Miroir de `MeeshyContextReference` (iOS).
 *
 * L'égalité compare aussi l'action par identité, là où iOS ne compte que sa présence : Compose mémorise déjà les
 * fermetures d'un hôte (saut fort), et une égalité aveugle à l'action sauterait une ligne dont la fermeture a changé
 * de capture — elle ouvrirait la feuille d'hier.
 */
@Immutable
public data class MeeshyContextReference(
    val id: String,
    val text: String,
    val spokenLabel: String,
    val systemImage: ImageVector? = null,
    val hint: String? = null,
    val action: (() -> Unit)? = null,
)

// endregion

// region Ligne de références

/**
 * **La ligne de références** : une rangée de segments séparés par « · », chacun bouton de SA feuille ; ni fond, ni
 * capsule. Absente si vide (loi 13). Tout tient : elle est posée selon [alignment], sans estompe. Elle déborde : elle
 * défile, et ses bords s'estompent par la loi de K04 (`fadingEdges`). Groupe de parcours nommé [label] ; chaque
 * référence est un élément nommé par son `spokenLabel`. Miroir de `MeeshyContextReferenceLine` (iOS).
 */
@Composable
public fun MeeshyContextReferenceLine(
    label: String,
    references: List<MeeshyContextReference>,
    modifier: Modifier = Modifier,
    alignment: MeeshyContextAlignment = MeeshyContextAlignment.Center,
    surface: MeeshyContextSurface = MeeshyContextSurface.Media,
    tint: Color? = null,
    haptic: MeeshyContextHaptic = MeeshyContextHaptic.Light,
    enabled: Boolean = true,
) {
    assert(label.isNotEmpty()) { "MeeshyContextReferenceLine : le nom accessible est obligatoire" }
    val visible = remember(references) { MeeshyContextLinesRule.visibleItems(references) { it.text } }
    if (visible.isEmpty()) return
    val inks = meeshyContextInks(surface, tint)
    val style = meeshyContextTextStyle(MeeshyContextLinesRecipe.REFERENCE_TEXT_SIZE)
    val scroll = rememberScrollState()
    val fades = rememberEdgeFades(scroll, LocalReduceMotion.current)
    val isRightToLeft = LocalLayoutDirection.current == LayoutDirection.Rtl

    Box(
        modifier = modifier
            .fillMaxWidth()
            .then(if (enabled) Modifier else Modifier.alpha(MeeshyContextLinesRecipe.DISABLED_OPACITY))
            .semantics {
                contentDescription = label
                isTraversalGroup = true
            },
        contentAlignment = if (alignment == MeeshyContextAlignment.Center) Alignment.Center else Alignment.CenterStart,
    ) {
        Row(
            modifier = Modifier.fadingEdges(fades, isRightToLeft).horizontalScroll(scroll),
            horizontalArrangement = Arrangement.spacedBy(MeeshyContextLinesRecipe.ITEM_GAP),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            visible.forEachIndexed { index, reference ->
                key(reference.id) {
                    if (index > 0) {
                        Text(text = SEPARATOR, modifier = Modifier.clearAndSetSemantics { }, style = style, color = inks.faint)
                    }
                    ContextReferenceSegment(reference = reference, inks = inks, style = style, haptic = haptic, enabled = enabled)
                }
            }
        }
    }
}

private const val SEPARATOR: String = "·"

/** Un segment : glyphe éventuel et texte, un élément nommé par `spokenLabel`, bouton s'il a une action. */
@Composable
private fun ContextReferenceSegment(
    reference: MeeshyContextReference,
    inks: MeeshyContextInks,
    style: TextStyle,
    haptic: MeeshyContextHaptic,
    enabled: Boolean,
) {
    val source = remember { MutableInteractionSource() }
    val opacity = rememberContextLineOpacity(source)
    val gesture = meeshyContextGesture(
        source = source,
        label = reference.spokenLabel,
        hint = reference.hint,
        enabled = enabled,
        haptic = haptic,
        longPressLabel = null,
        action = reference.action,
        onLongPress = null,
    )
    Row(
        modifier = Modifier
            .graphicsLayer { alpha = opacity.value }
            .then(gesture)
            .semantics(mergeDescendants = true) { contentDescription = reference.spokenLabel },
        horizontalArrangement = Arrangement.spacedBy(MeeshyContextLinesRecipe.ITEM_GAP),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        reference.systemImage?.let { image ->
            ContextSilent {
                Icon(image, contentDescription = null, tint = inks.text, modifier = Modifier.size(MeeshyContextLinesRecipe.NOTE_SIZE))
            }
        }
        Text(
            text = reference.text,
            modifier = Modifier.clearAndSetSemantics { },
            style = style,
            color = inks.text,
            maxLines = 1,
            softWrap = false,
        )
    }
}

// endregion

// region Puce

/**
 * **La puce** : un verre posé sur le contenu (glyphe ou [leading], valeur, détail, chevron). Le verre vient de K01
 * ([MeeshyGlass]), qui répond au toucher quand elle a une action ; K24 ne le dessine pas. Le lecteur d'écran dit
 * « nom, valeur » : [label], puis [title] et [detail] (`chipValue`) ; [isExpanded] vrai la dit sélectionnée. Un libellé
 * qui ne tient pas laisse un disque à glyphe ; sans glyphe, il se tronque. Miroir de `MeeshyContextChip` (iOS).
 *
 * - [glassTint] teint le verre de K01 ; [tint] remplace l'encre.
 * - [updatesFrequently] (le chrono) : TalkBack lit déjà la valeur qui change sur l'élément focalisé ; aucune région
 *   vivante n'est posée, elle annoncerait chaque seconde hors du focus (iOS : `.updatesFrequently`).
 * - [enabled] faux : ni action, ni haptique, ni réponse du verre, opacité de K02.
 */
@Composable
public fun MeeshyContextChip(
    label: String,
    title: String,
    modifier: Modifier = Modifier,
    systemImage: ImageVector? = null,
    detail: String? = null,
    showsChevron: Boolean? = null,
    isExpanded: Boolean? = null,
    tone: MeeshyGlassTone? = null,
    glassTint: Color? = null,
    tint: Color? = null,
    @Suppress("UNUSED_PARAMETER") updatesFrequently: Boolean = false,
    isPressed: Boolean? = null,
    hint: String? = null,
    haptic: MeeshyContextHaptic = MeeshyContextHaptic.Light,
    enabled: Boolean = true,
    onLongPress: (() -> Unit)? = null,
    longPressLabel: String? = null,
    action: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
) {
    assert(label.isNotEmpty()) { "MeeshyContextChip : le nom accessible est obligatoire" }
    if (leading == null && !MeeshyContextLinesRule.showsChip(title, systemImage != null)) return
    val shownTitle = MeeshyContextLinesRule.visibleText(title)
    val shownDetail = MeeshyContextLinesRule.visibleText(detail)
    val chevron = MeeshyContextLinesRule.showsChevron(hasAction = action != null, requested = showsChevron)
    val value = MeeshyContextLinesRule.chipValue(title, detail)
    val resolvedTone = tone ?: LocalMeeshyGlassTone.current
    val ink = tint ?: if (resolvedTone == MeeshyGlassTone.Theme) MeeshyTheme.tokens.textPrimary else MeeshyMediaChromeColors.OnMedia
    val detailInk = ink.copy(alpha = ink.alpha * MeeshyContextLinesRule.chipDetailOpacity(resolvedTone))
    val style = meeshyContextTextStyle(MeeshyContextLinesRecipe.CHIP_TEXT_SIZE)
    val source = remember { MutableInteractionSource() }
    val gesture = meeshyContextGesture(source, label, hint, enabled, haptic, longPressLabel, action, onLongPress)
    val responds = action != null && enabled
    val glass = ChipGlass(
        tone = resolvedTone,
        tint = glassTint,
        source = if (responds) source else null,
        pressed = if (responds) isPressed else null,
    )
    val reduceMotion = LocalReduceMotion.current
    val rotationSpec: AnimationSpec<Float> =
        if (reduceMotion) snap() else tween(durationMillis = MeeshyContextLinesRecipe.FADE_DURATION_MILLIS, easing = EaseOut)
    val rotation = animateFloatAsState(targetValue = if (isExpanded == true) HALF_TURN else 0f, animationSpec = rotationSpec, label = "meeshyContextChevron")
    val glyph: @Composable () -> Unit = {
        ContextSilent {
            if (leading != null) {
                leading()
            } else if (systemImage != null) {
                Icon(systemImage, contentDescription = null, tint = ink, modifier = Modifier.size(MeeshyContextLinesRecipe.CHIP_GLYPH_SIZE))
            }
        }
    }

    LongPressConfiguration(isOn = onLongPress != null) {
        ChipFitLayout(
            modifier = modifier
                .then(if (enabled) Modifier else Modifier.alpha(MeeshyContextLinesRecipe.DISABLED_OPACITY))
                .then(gesture)
                .semantics(mergeDescendants = true) {
                    contentDescription = label
                    if (value.isNotEmpty()) stateDescription = value
                    if (isExpanded == true) selected = true
                },
            hasGlyph = leading != null || systemImage != null,
            pill = {
                ChipSurface(glass = glass, modifier = Modifier.height(MeeshyContextLinesRecipe.CHIP_HEIGHT)) {
                    Row(
                        modifier = Modifier.padding(horizontal = MeeshyContextLinesRecipe.CHIP_PADDING),
                        horizontalArrangement = Arrangement.spacedBy(MeeshyContextLinesRecipe.ITEM_GAP),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (leading != null || systemImage != null) glyph()
                        if (shownTitle != null) {
                            Text(
                                text = shownTitle,
                                modifier = Modifier.weight(1f, fill = false).clearAndSetSemantics { },
                                style = style,
                                color = ink,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        if (shownDetail != null) {
                            Text(text = shownDetail, modifier = Modifier.clearAndSetSemantics { }, style = style, color = detailInk, maxLines = 1, softWrap = false)
                        }
                        if (chevron) {
                            ContextSilent {
                                Icon(
                                    imageVector = MeeshyIcons.ChevronDown,
                                    contentDescription = null,
                                    tint = ink,
                                    modifier = Modifier
                                        .size(MeeshyContextLinesRecipe.CHEVRON_SIZE)
                                        .graphicsLayer { rotationZ = rotation.value },
                                )
                            }
                        }
                    }
                }
            },
            disc = {
                ChipSurface(glass = glass, modifier = Modifier.size(MeeshyContextLinesRecipe.CHIP_HEIGHT)) { glyph() }
            },
        )
    }
}

private const val HALF_TURN: Float = 180f

/** Ce que la puce demande à K01 : un verre, son ton, sa teinte, et la réponse au toucher quand elle se touche. */
@Immutable
private data class ChipGlass(
    val tone: MeeshyGlassTone,
    val tint: Color?,
    val source: MutableInteractionSource?,
    val pressed: Boolean?,
)

/** Le verre de la puce, en capsule (le disque en est un cas) : K01, et lui seul. */
@Composable
private fun ChipSurface(glass: ChipGlass, modifier: Modifier, content: @Composable () -> Unit) {
    MeeshyGlass(
        modifier = modifier,
        shape = CircleShape,
        tone = glass.tone,
        tint = glass.tint,
        interactionSource = glass.source,
        pressed = glass.pressed,
    ) {
        Box(Modifier.align(Alignment.Center)) { content() }
    }
}

private enum class ChipSlot { Pill, Disc }

/**
 * Le libellé tient-il ? La capsule, sinon le disque à glyphe (`MeeshyContextChipFit`, iOS : `ViewThatFits`). La largeur
 * naturelle se lit par la mesure intrinsèque : le disque n'est composé que s'il sert, et rien n'est mesuré deux fois.
 */
@Composable
private fun ChipFitLayout(
    modifier: Modifier,
    hasGlyph: Boolean,
    pill: @Composable () -> Unit,
    disc: @Composable () -> Unit,
) {
    SubcomposeLayout(modifier) { constraints ->
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val pills = subcompose(ChipSlot.Pill, pill)
        val natural = pills.maxOfOrNull { it.maxIntrinsicWidth(MeeshyContextLinesRecipe.CHIP_HEIGHT.roundToPx()) } ?: 0
        val fits = !hasGlyph || MeeshyContextChipFit.showsTitle(titleWidth = natural.toDp(), available = loose.maxWidth.toDp())
        val placeables = (if (fits) pills else subcompose(ChipSlot.Disc, disc)).map { it.measure(loose) }
        val width = constraints.constrainWidth(placeables.maxOfOrNull { it.width } ?: 0)
        val height = constraints.constrainHeight(placeables.maxOfOrNull { it.height } ?: 0)
        layout(width, height) { placeables.forEach { it.place(0, 0) } }
    }
}

// endregion
