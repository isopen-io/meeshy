package me.meeshy.ui.component.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyMediaChromeColors

/**
 * **Les repères d'aimantation (K23)**, posés au-dessus des objets d'une scène, sous les cibles de dépôt et sous tout le
 * chrome. Le calque remplit ce que l'hôte lui donne.
 *
 * Pendant un glissé : la ligne ENGAGÉE seule, pleine, d'un bord à l'autre ; les lignes [candidates] et le contour de la
 * scène ([showsBounds]) ne se tracent que si l'hôte les passe. Au repos ([active] faux), rien dans l'arbre. Le calque ne
 * prend aucun toucher et se tait pour le lecteur d'écran ; il joue un `light` à l'entrée de chaque NOUVELLE ligne engagée
 * ([MeeshySnapHaptic.None] laisse l'hôte jouer le sien).
 *
 * Il ne décide pas des lignes : il reçoit des fractions (0…1 du calque, comptées depuis la gauche physique, sans miroir en
 * RTL, une scène est un média). Performance : une seule surface de dessin, redessinée quand ce qu'elle peint change de
 * VALEUR (le dessin est retenu par valeur, même si l'hôte recompose) ; cent mouvements du doigt à lignes égales ne la
 * redessinent pas. Jumeau iOS : `MeeshySnapGuides`.
 */
@Composable
public fun MeeshySnapGuides(
    active: Boolean,
    modifier: Modifier = Modifier,
    engaged: MeeshySnapLines = MeeshySnapLines.None,
    candidates: MeeshySnapLines = MeeshySnapLines.None,
    showsBounds: Boolean = false,
    cornerRadius: Dp = 0.dp,
    haptic: MeeshySnapHaptic = MeeshySnapHaptic.Light,
) {
    val haptics = rememberMeeshyHaptics()
    val currentHaptic = rememberUpdatedState(haptic)
    val current = if (active) MeeshySnapGuidesRule.sanitized(engaged) else MeeshySnapLines.None
    val previous = remember { MeeshySnapLinesHolder(current) }
    LaunchedEffect(current) {
        MeeshySnapGuidesRule.perform(previous.lines, current, currentHaptic.value) { haptics.light() }
        previous.lines = current
    }
    val plan = MeeshySnapGuidesRule.plan(isActive = active, engaged = engaged, candidates = candidates) ?: return
    MeeshySnapGuidesLayer(plan = plan, showsBounds = showsBounds, cornerRadius = cornerRadius, modifier = modifier)
}

private class MeeshySnapLinesHolder(var lines: MeeshySnapLines)

@Composable
private fun MeeshySnapGuidesLayer(
    plan: MeeshySnapGuidesPlan,
    showsBounds: Boolean,
    cornerRadius: Dp,
    modifier: Modifier,
) {
    val style = remember { MeeshySelectionFeedbackRecipe.guides() }
    val draw = remember(plan, showsBounds, cornerRadius, style) { guidesDrawing(plan, showsBounds, cornerRadius, style) }
    Canvas(modifier.fillMaxSize().clearAndSetSemantics { }, onDraw = draw)
}

private fun guidesDrawing(
    plan: MeeshySnapGuidesPlan,
    showsBounds: Boolean,
    cornerRadius: Dp,
    style: MeeshySnapGuidesStyle,
): DrawScope.() -> Unit = {
    if (size.width > 0f && size.height > 0f) {
        drawCandidates(plan.candidates, style)
        if (showsBounds) drawBounds(style, cornerRadius)
        drawEngaged(plan.engaged, style)
    }
}

private fun DrawScope.segments(lines: MeeshySnapLines): Path = Path().apply {
    MeeshySnapGuidesRule.points(lines.vertical, size.width).forEach { x ->
        moveTo(x, 0f)
        lineTo(x, size.height)
    }
    MeeshySnapGuidesRule.points(lines.horizontal, size.height).forEach { y ->
        moveTo(0f, y)
        lineTo(size.width, y)
    }
}

private fun DrawScope.drawCandidates(lines: MeeshySnapLines, style: MeeshySnapGuidesStyle) {
    if (lines.isEmpty) return
    val dash = PathEffect.dashPathEffect(style.candidateDash.map { it.dp.toPx() }.toFloatArray())
    drawPath(
        path = segments(lines),
        color = MeeshyMediaChromeColors.OnMedia.copy(alpha = style.candidateOpacity),
        style = Stroke(width = style.candidateWidth.dp.toPx(), pathEffect = dash),
    )
}

private fun DrawScope.drawBounds(style: MeeshySnapGuidesStyle, cornerRadius: Dp) {
    val inset = style.boundsInset.dp.toPx()
    drawRoundRect(
        color = MeeshyMediaChromeColors.OnMedia.copy(alpha = style.boundsOpacity),
        topLeft = Offset(inset, inset),
        size = Size(size.width - 2 * inset, size.height - 2 * inset),
        cornerRadius = CornerRadius((cornerRadius.toPx() - inset).coerceAtLeast(0f)),
        style = Stroke(width = style.boundsWidth.dp.toPx()),
    )
}

/** La ligne engagée : un liseré sombre de chaque côté, puis le trait jaune par-dessus. */
private fun DrawScope.drawEngaged(lines: MeeshySnapLines, style: MeeshySnapGuidesStyle) {
    if (lines.isEmpty) return
    val path = segments(lines)
    val width = style.engagedWidth.dp.toPx()
    drawPath(path, MeeshyMediaChromeColors.Scrim, style = Stroke(width = width + 2 * style.engagedEdgeWidth.dp.toPx()))
    drawPath(path, MeeshyMediaChromeColors.MediaSnap, style = Stroke(width = width))
}
