package me.meeshy.ui.component.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContentColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import me.meeshy.ui.haptics.MeeshyHaptics
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import kotlin.math.min

private val mediaInk: Color = Color.White

/** Un toucher : un impact (K02, site unique) puis l'action, ou rien si l'hôte joue son propre retour. */
private fun performContextTap(haptic: MeeshyContextHaptic, haptics: MeeshyHaptics, action: () -> Unit) {
    MeeshyGlassButtonTrigger.perform(
        isEnabled = true,
        haptic = haptic.glassHaptic,
        play = { played -> if (played == MeeshyGlassButtonHaptic.Light) haptics.light() },
        action = action,
    )
}

/** Un chevron dessiné : pas de dépendance aux icônes étendues. */
@Composable
private fun Chevron(tint: Color, modifier: Modifier) {
    Canvas(modifier = modifier) {
        val stroke = size.minDimension * 0.12f
        val path = Path().apply {
            moveTo(size.width * 0.2f, size.height * 0.35f)
            lineTo(size.width * 0.5f, size.height * 0.65f)
            lineTo(size.width * 0.8f, size.height * 0.35f)
        }
        drawPath(path = path, color = tint, style = Stroke(width = stroke, cap = StrokeCap.Round))
    }
}

/** L'encre d'un élément : `tint` la remplace, sinon l'encre de la surface. Miroir de `ink` (iOS). */
private fun inkFor(surface: MeeshyContextSurface, tint: Color?, contentColor: Color): Color =
    tint ?: when (surface) {
        MeeshyContextSurface.Media -> mediaInk
        MeeshyContextSurface.Theme -> contentColor
    }

/** Le texte ne grandit que jusqu'à ×1,5 : au-delà, la ligne reste dans sa place (fiche K24 § 5). */
@Composable
private fun CappedTextScale(content: @Composable () -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(
        LocalDensity provides Density(density.density, min(density.fontScale, MeeshyContextLinesRecipe.MAX_TEXT_SCALE)),
        content = content,
    )
}

/**
 * La ligne de son : une note, « titre · auteur », une onde de 18 barres. Un seul élément pour le lecteur d'écran ; un
 * toucher rouvre sa feuille. Miroir de `MeeshyContextSoundLine` (iOS).
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
public fun MeeshyContextSoundLine(
    label: String,
    modifier: Modifier = Modifier,
    title: String = "",
    levels: List<Float>? = null,
    detail: String? = null,
    systemImage: ImageVector? = null,
    alignment: MeeshyContextAlignment = MeeshyContextAlignment.Center,
    hint: String? = null,
    action: (() -> Unit)? = null,
    onLongPress: (() -> Unit)? = null,
    longPressLabel: String? = null,
    haptic: MeeshyContextHaptic = MeeshyContextHaptic.Light,
    surface: MeeshyContextSurface = MeeshyContextSurface.Media,
    tint: Color? = null,
    leading: (@Composable () -> Unit)? = null,
) {
    assert(label.isNotEmpty()) { "MeeshyContextSoundLine : le nom accessible est obligatoire" }
    if (!MeeshyContextLinesRule.soundLineHasContent(title, levels, detail)) return
    val haptics = rememberMeeshyHaptics()
    val contentColor = LocalContentColor.current
    val ink = inkFor(surface, tint, contentColor)
    val hasAction = action != null
    val source = remember { MutableInteractionSource() }
    val isPressed by source.collectIsPressedAsState()
    val bars = MeeshyContextWaveRule.bars(levels, MeeshyContextLinesRecipe.BAR_COUNT)
    val rowAlignment = if (alignment == MeeshyContextAlignment.Leading) Arrangement.Start else Arrangement.Center

    CappedTextScale {
        Row(
            modifier = modifier
                .fillMaxWidth()
                .graphicsLayer { alpha = MeeshyContextLinesRule.lineOpacity(isPressed, isHovered = false) }
                .semantics(mergeDescendants = true) {
                    contentDescription = label
                    if (hint != null) stateDescription = hint
                }
                .then(
                    if (hasAction) {
                        Modifier.clickable(
                            interactionSource = source,
                            indication = null,
                            role = Role.Button,
                            onClick = {
                                performContextTap(haptic, haptics) { action?.invoke() }
                            },
                        )
                    } else {
                        Modifier
                    },
                )
                .padding(horizontal = 8.dp),
            horizontalArrangement = rowAlignment,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (leading != null) {
                leading()
                Spacer(Modifier.width(6.dp))
            } else if (systemImage != null) {
                Icon(systemImage, contentDescription = null, tint = ink.copy(alpha = MeeshyContextLinesRecipe.TEXT_OPACITY), modifier = Modifier.size(MeeshyIconSize.sm))
                Spacer(Modifier.width(6.dp))
            }
            if (title.isNotBlank()) {
                Text(
                    text = if (detail != null) "$title · $detail" else title,
                    style = TextStyle(fontSize = MeeshyFontSize.small, fontWeight = FontWeight.SemiBold),
                    color = ink.copy(alpha = MeeshyContextLinesRecipe.TEXT_OPACITY),
                    maxLines = 1,
                )
            }
            if (levels != null) {
                Spacer(Modifier.width(8.dp))
                WaveForm(bars = bars, ink = ink.copy(alpha = MeeshyContextLinesRecipe.WAVE_OPACITY))
            }
        }
    }
}

/** L'onde : 18 barres dessinées en une passe, chacune bornée au plancher. */
@Composable
private fun WaveForm(bars: List<Double>, ink: Color) {
    Canvas(
        modifier = Modifier.size(
            width = MeeshyContextLinesRecipe.WAVE_BAR_PITCH * MeeshyContextLinesRecipe.BAR_COUNT,
            height = MeeshyContextLinesRecipe.WAVE_HEIGHT,
        ),
    ) {
        val pitch = MeeshyContextLinesRecipe.WAVE_BAR_PITCH.toPx()
        val barWidth = MeeshyContextLinesRecipe.WAVE_BAR_WIDTH.toPx()
        val maxHeight = size.height
        bars.forEachIndexed { index, level ->
            val height = maxHeight * level.toFloat()
            drawRoundRect(
                color = ink,
                topLeft = Offset(index * pitch, (maxHeight - height) / 2f),
                size = Size(barWidth, height),
                cornerRadius = CornerRadius(barWidth / 2f),
            )
        }
    }
}

/** Une référence de la ligne : un bouton de sa feuille, nommé par [spokenLabel]. Miroir de `MeeshyContextReference`. */
@Composable
public fun MeeshyContextReference(
    text: String,
    spokenLabel: String,
    modifier: Modifier = Modifier,
    systemImage: ImageVector? = null,
    hint: String? = null,
    action: (() -> Unit)? = null,
    haptic: MeeshyContextHaptic = MeeshyContextHaptic.Light,
    ink: Color = mediaInk,
) {
    val haptics = rememberMeeshyHaptics()
    val source = remember { MutableInteractionSource() }
    val isPressed by source.collectIsPressedAsState()
    Row(
        modifier = modifier
            .graphicsLayer { alpha = MeeshyContextLinesRule.lineOpacity(isPressed, isHovered = false) }
            .semantics(mergeDescendants = true) {
                contentDescription = spokenLabel
                if (hint != null) stateDescription = hint
            }
            .then(
                if (action != null) {
                    Modifier.clickable(
                        interactionSource = source,
                        indication = null,
                        role = Role.Button,
                        onClick = { performContextTap(haptic, haptics) { action() } },
                    )
                } else {
                    Modifier
                },
            ),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (systemImage != null) {
            Icon(systemImage, contentDescription = null, tint = ink.copy(alpha = MeeshyContextLinesRecipe.TEXT_OPACITY), modifier = Modifier.size(MeeshyIconSize.sm))
            Spacer(Modifier.width(4.dp))
        }
        Text(
            text = text,
            style = TextStyle(fontSize = MeeshyFontSize.subhead, fontWeight = FontWeight.SemiBold),
            color = ink.copy(alpha = MeeshyContextLinesRecipe.TEXT_OPACITY),
            maxLines = 1,
        )
    }
}

/**
 * La ligne de références : une rangée de segments séparés par « · ». Quand elle déborde, elle défile et s'estompe à
 * droite ; sinon elle tient posée. Une ligne vide n'existe pas. Miroir de `MeeshyContextReferenceLine` (iOS).
 */
@Composable
public fun MeeshyContextReferenceLine(
    label: String,
    references: List<MeeshyContextReferenceItem>,
    modifier: Modifier = Modifier,
    alignment: MeeshyContextAlignment = MeeshyContextAlignment.Center,
    haptic: MeeshyContextHaptic = MeeshyContextHaptic.Light,
    ink: Color = mediaInk,
) {
    val visible = MeeshyContextLinesRule.visibleItems(references) { it.text }
    if (visible.isEmpty()) return
    val scroll = rememberScrollState()
    val overflows = scroll.maxValue > 0
    CappedTextScale {
        Row(
            modifier = modifier
                .semantics(mergeDescendants = false) { contentDescription = label }
                .fillMaxWidth()
                .horizontalScroll(scroll)
                .then(
                    if (overflows) {
                        Modifier
                            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                            .drawWithContent {
                                drawContent()
                                drawRect(
                                    brush = Brush.horizontalGradient(
                                        colors = listOf(Color.Black, Color.Transparent),
                                        startX = size.width - MeeshyContextLinesRecipe.FADE_WIDTH.toPx(),
                                        endX = size.width,
                                    ),
                                    blendMode = BlendMode.DstIn,
                                )
                            }
                    } else {
                        Modifier
                    },
                ),
            horizontalArrangement = if (alignment == MeeshyContextAlignment.Leading) Arrangement.Start else Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            visible.forEachIndexed { index, item ->
                if (index > 0) {
                    Text(
                        text = "·",
                        color = ink.copy(alpha = MeeshyContextLinesRecipe.WAVE_OPACITY),
                        modifier = Modifier.padding(horizontal = 4.dp),
                    )
                }
                MeeshyContextReference(
                    text = item.text,
                    spokenLabel = item.spokenLabel,
                    systemImage = item.systemImage,
                    hint = item.hint,
                    action = item.action,
                    haptic = haptic,
                    ink = ink,
                )
            }
        }
    }
}

/** Un élément de la ligne de références : le texte affiché, son nom parlé et son action. */
public data class MeeshyContextReferenceItem(
    val text: String,
    val spokenLabel: String,
    val systemImage: ImageVector? = null,
    val hint: String? = null,
    val action: (() -> Unit)? = null,
)

/**
 * La puce de verre : un glyphe, un libellé, un chevron. Son verre passe par K01 ([MeeshyGlass]) ; un libellé trop long
 * ne garde que son disque. Miroir de `MeeshyContextChip` (iOS).
 */
@Composable
public fun MeeshyContextChip(
    label: String,
    title: String,
    systemImage: ImageVector?,
    modifier: Modifier = Modifier,
    detail: String? = null,
    showsChevron: Boolean? = null,
    isExpanded: Boolean? = null,
    tone: MeeshyGlassTone? = null,
    glassTint: Color? = null,
    tint: Color? = null,
    updatesFrequently: Boolean = false,
    isPressed: Boolean? = null,
    haptic: MeeshyContextHaptic = MeeshyContextHaptic.Light,
    action: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
) {
    assert(label.isNotEmpty()) { "MeeshyContextChip : le nom accessible est obligatoire" }
    if (!MeeshyContextLinesRule.showsChip(title, systemImage != null)) return
    val haptics = rememberMeeshyHaptics()
    val source = remember { MutableInteractionSource() }
    val touched by source.collectIsPressedAsState()
    val resolvedTone = tone ?: LocalMeeshyGlassTone.current
    val ink = tint ?: LocalContentColor.current
    val hasAction = action != null
    val chevron = MeeshyContextLinesRule.showsChevron(hasAction, showsChevron)
    val value = MeeshyContextLinesRule.chipValue(title, detail)
    CappedTextScale {
        MeeshyGlass(
            modifier = modifier
                .height(MeeshyContextLinesRecipe.CHIP_HEIGHT)
                .semantics(mergeDescendants = true) {
                    contentDescription = label
                    stateDescription = value
                    if (isExpanded != null) selected = isExpanded
                    if (updatesFrequently) liveRegion = LiveRegionMode.Polite
                }
                .then(
                    if (hasAction) {
                        Modifier.clickable(
                            interactionSource = source,
                            indication = null,
                            role = Role.Button,
                            onClick = { performContextTap(haptic, haptics) { action?.invoke() } },
                        )
                    } else {
                        Modifier
                    },
                ),
            shape = RoundedCornerShape(percent = 50),
            tone = resolvedTone,
            tint = glassTint,
            pressed = isPressed ?: touched,
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (leading != null) {
                    leading()
                    Spacer(Modifier.width(6.dp))
                } else if (systemImage != null) {
                    Icon(systemImage, contentDescription = null, tint = ink, modifier = Modifier.size(MeeshyIconSize.md))
                    Spacer(Modifier.width(6.dp))
                }
                if (title.isNotBlank()) {
                    Text(
                        text = title,
                        style = TextStyle(fontSize = MeeshyFontSize.subhead, fontWeight = FontWeight.SemiBold),
                        color = ink.copy(alpha = MeeshyContextLinesRecipe.TEXT_OPACITY),
                        maxLines = 1,
                    )
                }
                if (detail != null && detail.isNotBlank()) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = detail,
                        style = TextStyle(fontSize = MeeshyFontSize.subhead),
                        color = ink.copy(alpha = MeeshyContextLinesRule.chipDetailOpacity(resolvedTone)),
                        maxLines = 1,
                    )
                }
                if (chevron) {
                    Spacer(Modifier.width(6.dp))
                    Chevron(tint = ink, modifier = Modifier.size(MeeshyIconSize.sm))
                }
            }
        }
    }
}
