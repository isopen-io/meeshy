package me.meeshy.ui.component.kit

import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.floor
import kotlin.math.max
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyTheme

/** La tête lue au lecteur d'écran se rafraîchit au quart de seconde : la lecture n'invalide pas la piste à chaque image. */
private const val PLAYHEAD_SPOKEN_RESOLUTION = 4.0

/**
 * **La piste de coupe** (K21) : désigne sur UNE piste, qui montre la source entière, la plage qu'on garde. Deux poignées
 * HORS de la plage (leur bord intérieur est la borne), les zones écartées voilées, une tête de lecture, le début, la durée
 * gardée et la fin lisibles dessous. Pendant iOS : `MeeshyTrimTrack`.
 *
 * - [content] (onde, vignettes) est celui de l'hôte, rogné à la piste sur un lit sombre ; les textes aussi : la piste ne
 *   formate rien ([timeText], [keptText]). Le ton ([LocalMeeshyGlassTone]) ne teinte que le relevé. Aucun verre.
 * - [duration] : la largeur rendue vaut TOUTE la source. [minimumSpan] est obligatoire et positif ; [maximumSpan] borne la
 *   plage gardée. Au plancher et au plafond, la poignée s'arrête : elle ne traverse ni ne pousse l'autre.
 * - Glisser une poignée la suit dans la même image ; un appui long de 0,4 s ouvre la loupe de précision
 *   ([MeeshyTrimTrackPrecision.Loupe]). Toucher la piste y pose la tête ([onSeek]) ; un glissé vertical reste à l'hôte.
 * - [playhead] est lue au dessin : l'horloge de l'hôte n'invalide pas la piste. Nulle ⇒ ni trait ni élément d'accessibilité.
 * - [onEditingChanged] `(part, true)` au début d'un geste, `(part, false)` au lever, à l'annulation, à la disparition doigt
 *   posé, et autour de chaque ajustement au clavier ou au lecteur d'écran : l'hôte en fait UN pas d'annulation.
 * - [enabled] faux : contenu à 40 %, ni geste ni haptique, aucun focus, annoncée désactivée.
 * - À TalkBack : un groupe nommé `names.track` (valeur = durée gardée), puis Début, Tête (si [onSeek]), Fin, chacun réglable
 *   (`progressBarRangeInfo` et `setProgress`).
 * - Le temps ne se met pas en miroir : la piste et son relevé sont forcés de gauche à droite.
 */
@Composable
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
public fun MeeshyTrimTrack(
    names: MeeshyTrimTrackNames,
    range: ClosedFloatingPointRange<Double>,
    onRangeChange: (ClosedFloatingPointRange<Double>) -> Unit,
    duration: Double,
    minimumSpan: Double,
    timeText: (Double, MeeshyTrimTrackTimeStyle) -> String,
    modifier: Modifier = Modifier,
    maximumSpan: Double? = null,
    keptText: String? = null,
    playhead: (() -> Double)? = null,
    onSeek: ((Double) -> Unit)? = null,
    selection: MeeshyTrimTrackSelection = MeeshyTrimTrackSelection.Kept,
    height: MeeshyTrimTrackHeight = MeeshyTrimTrackHeight.Regular,
    precision: MeeshyTrimTrackPrecision = MeeshyTrimTrackPrecision.Loupe,
    step: Double = MeeshyTrimTrackRule.DEFAULT_STEP,
    haptic: MeeshyTrimTrackHaptic = MeeshyTrimTrackHaptic.Standard,
    enabled: Boolean = true,
    onEditingChanged: ((MeeshyTrimTrackPart, Boolean) -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    require(minimumSpan > 0.0) { "MeeshyTrimTrack : la durée minimale est obligatoire et positive" }
    val haptics = rememberMeeshyHaptics()
    val session = remember(haptics) { MeeshyTrimTrackSession(haptics) }
    val rule = remember(duration, minimumSpan, maximumSpan) { MeeshyTrimTrackRule(duration, minimumSpan, maximumSpan) }
    val canSeek = onSeek != null
    val interaction = remember(rule, selection, haptic, step, enabled, canSeek) {
        MeeshyTrimTrackInteraction(rule, selection, haptic, step, enabled, canSeek)
    }
    val reduceMotion = LocalReduceMotion.current
    val density = LocalDensity.current.density
    val isDark = MeeshyTheme.isDark
    val forcedHeld = LocalMeeshyTrimTrackForcesHeld.current
    val forcesPrecise = LocalMeeshyTrimTrackForcesPrecise.current
    val recipe = MeeshyTrimTrackRecipe.resolve(
        tone = LocalMeeshyGlassTone.current,
        selection = selection,
        isEnabled = enabled,
        held = forcedHeld ?: session.held,
        isPrecise = session.isPrecise || forcesPrecise,
    )
    val isHeld = recipe.heldPart != null
    val stageHeight = MeeshyTrimTrackRecipe.height(height)

    val fade = if (reduceMotion) snap<Float>() else tween<Float>(MeeshyTrimTrackRecipe.LOUPE_FADE_MILLIS, easing = EaseOut)
    val chromeAlpha = animateFloatAsState(recipe.chromeOpacity, fade, label = "meeshy-trim-chrome")
    val startAlpha = animateFloatAsState(recipe.handleOpacity(MeeshyTrimTrackPart.Start), fade, label = "meeshy-trim-start-alpha")
    val endAlpha = animateFloatAsState(recipe.handleOpacity(MeeshyTrimTrackPart.End), fade, label = "meeshy-trim-end-alpha")
    val loupeAlpha = animateFloatAsState(if (recipe.isPrecise) 1f else 0f, fade, label = "meeshy-trim-loupe")
    val grow = if (reduceMotion) snap<Float>() else MeeshyMotion.springFast<Float>()
    val startGrip = animateFloatAsState(
        recipe.gripHeight(MeeshyTrimTrackPart.Start, isHovered = session.hovered == MeeshyTrimTrackPart.Start), grow, label = "meeshy-trim-start-grip",
    )
    val endGrip = animateFloatAsState(
        recipe.gripHeight(MeeshyTrimTrackPart.End, isHovered = session.hovered == MeeshyTrimTrackPart.End), grow, label = "meeshy-trim-end-grip",
    )
    val headWidth = animateFloatAsState(recipe.playheadWidth, grow, label = "meeshy-trim-head")
    val settle = if (isHeld || reduceMotion) {
        snap<Float>()
    } else {
        tween<Float>(MeeshyTrimTrackRecipe.SETTLE_MILLIS, easing = EaseOut)
    }
    val startShown = animateFloatAsState(range.start.toFloat(), settle, label = "meeshy-trim-start")
    val endShown = animateFloatAsState(range.endInclusive.toFloat(), settle, label = "meeshy-trim-end")
    val showsLoupe by remember { derivedStateOf { loupeAlpha.value > 0f } }
    val loupePart = recipe.heldPart?.takeIf { recipe.isPrecise } ?: session.preciseAnchor

    DisposableEffect(session) { onDispose { session.finish() } }

    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(
            modifier = modifier
                .graphicsLayer { alpha = recipe.contentOpacity }
                .semantics {
                    contentDescription = names.track
                    stateDescription = timeText(range.endInclusive - range.start, MeeshyTrimTrackTimeStyle.Spoken)
                    isTraversalGroup = true
                },
            verticalArrangement = Arrangement.spacedBy(MeeshyTrimTrackRecipe.READOUT_GAP_DP.dp),
        ) {
            BoxWithConstraints(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(stageHeight.dp)
                    .pointerInput(session, enabled) { if (enabled) trimTrackGestures(session) }
                    .pointerInput(session, enabled) { if (enabled) trimTrackHover(session) },
            ) {
                val geometry = MeeshyTrimTrackGeometry(constraints.maxWidth / density, MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP, duration)
                session.inputs = MeeshyTrimTrackInputs(range, onRangeChange, playhead, onSeek, onEditingChanged, interaction, geometry, precision)

                TrimTrackBed(recipe.bedColor, content)
                Canvas(Modifier.fillMaxSize()) {
                    val alpha = chromeAlpha.value
                    val start = if (isHeld) range.start else startShown.value.toDouble()
                    val end = if (isHeld) range.endInclusive else endShown.value.toDouble()
                    if (rule.canTrim) drawTrimVeil(geometry, start, end, recipe, alpha)
                    if (playhead != null) {
                        val raw = playhead()
                        val shown = if (canSeek) rule.playhead(raw, range, selection) else raw
                        drawTrimPlayhead(geometry.x(shown), headWidth.value, recipe, alpha)
                    }
                    if (rule.canTrim) {
                        val focusedPart = if (enabled) session.focused else null
                        val toCentre = loupeAlpha.value
                        drawTrimHandle(
                            MeeshyTrimTrackPart.Start, edge(MeeshyTrimTrackPart.Start, loupePart, toCentre, geometry, start),
                            recipe, startGrip.value, startAlpha.value, focusedPart == MeeshyTrimTrackPart.Start,
                        )
                        drawTrimHandle(
                            MeeshyTrimTrackPart.End, edge(MeeshyTrimTrackPart.End, loupePart, toCentre, geometry, end),
                            recipe, endGrip.value, endAlpha.value, focusedPart == MeeshyTrimTrackPart.End,
                        )
                    }
                }
                if (rule.canTrim) {
                    Canvas(Modifier.fillMaxSize().padding(horizontal = MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP.dp)) {
                        val alpha = loupeAlpha.value
                        if (alpha > 0f) {
                            val anchor = if (loupePart == MeeshyTrimTrackPart.Start) range.start else range.endInclusive
                            drawTrimLoupe(anchor, rule.preciseScale(geometry.pointsPerSecond), rule.duration, recipe, alpha)
                        }
                    }
                }
                TrimTrackAdjustables(
                    names = names, range = range, rule = rule, geometry = geometry, session = session, interaction = interaction,
                    timeText = timeText, playhead = playhead, canSeek = canSeek, enabled = enabled,
                    isLoupe = precision == MeeshyTrimTrackPrecision.Loupe, stageHeight = stageHeight, density = density,
                )
                if (rule.canTrim && (recipe.isPrecise || showsLoupe)) {
                    val time = if (loupePart == MeeshyTrimTrackPart.Start) range.start else range.endInclusive
                    MeeshyTrimTrackPreciseCapsule(
                        timeText(time, MeeshyTrimTrackTimeStyle.Precise),
                        recipe,
                        Modifier.align(Alignment.TopCenter).graphicsLayer { alpha = loupeAlpha.value },
                    )
                }
            }
            if (keptText != null) {
                MeeshyTrimTrackReadout(
                    start = timeText(range.start, MeeshyTrimTrackTimeStyle.Clock),
                    kept = keptText,
                    end = timeText(range.endInclusive, MeeshyTrimTrackTimeStyle.Clock),
                    recipe = recipe,
                    isDark = isDark,
                    chromeAlpha = { chromeAlpha.value },
                )
            }
        }
    }
}

/**
 * La borne d'une poignée, en dp : le doigt la mène, sauf en précision où la poignée tenue gagne le centre, sous le trait fixe.
 * Elle y glisse et en revient au rythme du fondu de la loupe ([toCentre], de 0 à 1), comme sur iOS ; d'un coup sous « réduire
 * les animations ».
 */
private fun edge(part: MeeshyTrimTrackPart, loupePart: MeeshyTrimTrackPart, toCentre: Float, geometry: MeeshyTrimTrackGeometry, time: Double): Float {
    val x = geometry.x(time)
    if (part != loupePart || toCentre <= 0f) return x
    val centre = geometry.inset + geometry.width / 2f
    return x + (centre - x) * toCentre
}

/** Le lit sombre et le contenu de l'hôte, rognés à la piste : les poignées se tiennent de part et d'autre. Masqué au lecteur d'écran. */
@Composable
private fun TrimTrackBed(bed: Color, content: @Composable () -> Unit) {
    Box(
        Modifier
            .fillMaxSize()
            .padding(horizontal = MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP.dp)
            .background(bed)
            .clipToBounds()
            .clearAndSetSemantics {},
    ) {
        content()
    }
}

/**
 * Les trois éléments réglables, dans l'ordre de la piste : Début, Tête de lecture (si `onSeek`), Fin. Invisibles : le dessin
 * est celui de la piste, ici seulement le nom, la valeur, la plage, le réglage, le focus et le clavier. Chacun porte une cible
 * de 48 dp centrée sur son trait.
 */
@Composable
@Suppress("LongParameterList")
private fun TrimTrackAdjustables(
    names: MeeshyTrimTrackNames,
    range: ClosedFloatingPointRange<Double>,
    rule: MeeshyTrimTrackRule,
    geometry: MeeshyTrimTrackGeometry,
    session: MeeshyTrimTrackSession,
    interaction: MeeshyTrimTrackInteraction,
    timeText: (Double, MeeshyTrimTrackTimeStyle) -> String,
    playhead: (() -> Double)?,
    canSeek: Boolean,
    enabled: Boolean,
    isLoupe: Boolean,
    stageHeight: Float,
    density: Float,
) {
    val half = MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP / 2f
    if (rule.canTrim) {
        TrimTrackAdjustable(
            part = MeeshyTrimTrackPart.Start, name = names.start, time = range.start, centre = geometry.x(range.start) - half,
            index = 0f, hint = if (isLoupe) names.precisionHint else null, timeText = timeText, session = session,
            interaction = interaction, enabled = enabled, stageHeight = stageHeight, density = density, geometry = geometry,
        )
    }
    if (playhead != null && canSeek) {
        val spoken by remember(playhead) { derivedStateOf { floor(playhead() * PLAYHEAD_SPOKEN_RESOLUTION) / PLAYHEAD_SPOKEN_RESOLUTION } }
        val shown = interaction.rule.playhead(spoken, range, interaction.selection)
        TrimTrackAdjustable(
            part = MeeshyTrimTrackPart.Playhead, name = names.playhead, time = shown, centre = geometry.x(shown),
            index = 1f, hint = null, timeText = timeText, session = session, interaction = interaction, enabled = enabled,
            stageHeight = stageHeight, density = density, geometry = geometry,
        )
    }
    if (rule.canTrim) {
        TrimTrackAdjustable(
            part = MeeshyTrimTrackPart.End, name = names.end, time = range.endInclusive, centre = geometry.x(range.endInclusive) + half,
            index = 2f, hint = if (isLoupe) names.precisionHint else null, timeText = timeText, session = session,
            interaction = interaction, enabled = enabled, stageHeight = stageHeight, density = density, geometry = geometry,
        )
    }
}

@Composable
@Suppress("LongParameterList")
private fun TrimTrackAdjustable(
    part: MeeshyTrimTrackPart,
    name: String,
    time: Double,
    centre: Float,
    index: Float,
    hint: String?,
    timeText: (Double, MeeshyTrimTrackTimeStyle) -> String,
    session: MeeshyTrimTrackSession,
    interaction: MeeshyTrimTrackInteraction,
    enabled: Boolean,
    stageHeight: Float,
    density: Float,
    geometry: MeeshyTrimTrackGeometry,
) {
    val reach = MeeshyTrimTrackRecipe.HIT_WIDTH_DP
    val total = (geometry.width + geometry.inset * 2f)
    val left = (centre - reach / 2f).coerceIn(0f, max(0f, total - reach))
    val spoken = timeText(time, MeeshyTrimTrackTimeStyle.Spoken)
    val bound = max(geometry.duration, 0.0).toFloat()
    Box(
        Modifier
            .offset { IntOffset((left * density).toInt(), 0) }
            .size(reach.dp, stageHeight.dp)
            .onFocusChanged { state ->
                if (state.isFocused) session.focused = part else if (session.focused == part) session.focused = null
            }
            .focusable(enabled)
            .onKeyEvent { event ->
                val command = event.toTrimCommand()
                if (command == null || event.type != KeyEventType.KeyDown) {
                    false
                } else {
                    session.play(interaction.perform(command, part, session.inputs.range, session.currentPlayhead()))
                    true
                }
            }
            .semantics(mergeDescendants = true) {
                contentDescription = name
                stateDescription = spoken
                progressBarRangeInfo = ProgressBarRangeInfo(time.toFloat().coerceIn(0f, bound), 0f..bound)
                traversalIndex = index
                if (!enabled) {
                    disabled()
                } else {
                    setProgress { target ->
                        session.play(interaction.accessibilityAdjust(part, target >= time.toFloat(), session.inputs.range, session.currentPlayhead()))
                        true
                    }
                    if (hint != null) onLongClick(label = hint) { false }
                }
            },
    )
}

private fun MeeshyTrimTrackSession.currentPlayhead(): Double = inputs.playhead?.invoke() ?: inputs.range.start

/** Le clavier : flèches (Maj : un centième), Page préc. / suiv., Début / Fin. → va toujours plus tard, même en RTL. */
private fun KeyEvent.toTrimCommand(): MeeshyTrimTrackCommand? = when (key) {
    Key.DirectionLeft -> if (isShiftPressed) MeeshyTrimTrackCommand.FineLeft else MeeshyTrimTrackCommand.ArrowLeft
    Key.DirectionRight -> if (isShiftPressed) MeeshyTrimTrackCommand.FineRight else MeeshyTrimTrackCommand.ArrowRight
    Key.PageUp -> MeeshyTrimTrackCommand.PageUp
    Key.PageDown -> MeeshyTrimTrackCommand.PageDown
    Key.MoveHome -> MeeshyTrimTrackCommand.Home
    Key.MoveEnd -> MeeshyTrimTrackCommand.End
    else -> null
}
