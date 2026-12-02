package me.meeshy.ui.component.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Spacer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.roundToInt
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **La frise du temps** (K22) : le temps d'une scène en pistes, une par objet, chacune avec son contenu réel, et la fenêtre
 * d'apparition de chaque objet qu'on y règle.
 *
 * - Une règle graduée qui se touche ([onSeek]), une tête de lecture que SEULE sa couche lit ([playhead], lue au dessin : elle
 *   doit lire un `State`) : ni les pistes, ni leurs contenus, ni la règle ne se recomposent quand la tête avance.
 * - Toucher une piste la choisit ([onSelect]) ; glisser sa barre la déplace, tirer ses poignées la règle. L'aperçu est LOCAL, et
 *   [onWindowCommit] part UNE fois au lâcher — jamais à l'annulation ni à la disparition doigt posé.
 * - Le bord qui bouge s'aimante (`SnapEngine`) à la tête, aux bords de la scène, aux bords et aux images clés des autres pistes ;
 *   pincer zoome le temps autour de la tête, jusqu'à [minimumVisibleSpan].
 * - Le contenu d'une barre, ses mots et leurs temps sont à l'hôte. Le ton (`LocalMeeshyGlassTone`) ne teinte que les encres.
 *   Aucun verre.
 * - Désactivée ([enabled] faux) : contenu à 40 %, ni geste ni haptique. [onWindowCommit] nul : lecture seule. [onSeek] nul :
 *   règle inerte.
 *
 * Un composant CONTRÔLÉ et AGNOSTIQUE : il ne connaît ni objet de scène, ni composeur, ni appel. [content] n'est jamais relancé
 * pendant un geste (sa clé est la piste, pas la fenêtre en cours) ; [transport] est le début de la ligne du haut, où l'hôte pose
 * lecture et horloge ; [empty] remplace les pistes quand [tracks] est vide (sans lui, rien : jamais une aide écrite par le kit).
 *
 * [frozen] fige un geste tenu ou une fenêtre zoomée pour le catalogue et ses instantanés : rien d'autre ne s'en sert.
 *
 * Pendant iOS : `MeeshyTimelineFrise`.
 */
@Composable
public fun MeeshyTimelineFrise(
    names: MeeshyTimelineFriseNames,
    tracks: List<MeeshyTimelineFriseTrack>,
    duration: Double,
    minimumSpan: Double,
    timeText: (Double, MeeshyTimelineFriseTimeStyle) -> String,
    onSelect: (String, Double?) -> Unit,
    modifier: Modifier = Modifier,
    selectedId: String? = null,
    playhead: (() -> Double)? = null,
    onSeek: ((Double) -> Unit)? = null,
    onWindowCommit: ((String, ClosedRange<Double>, MeeshyTimelineFrisePart) -> Unit)? = null,
    onKeyframe: ((String, String) -> Unit)? = null,
    snapping: MeeshyTimelineFriseSnapping = MeeshyTimelineFriseSnapping.Standard,
    step: Double = MeeshyTimelineFriseInteraction.DEFAULT_STEP,
    minimumVisibleSpan: Double = MeeshyTimelineFriseViewport.DEFAULT_MINIMUM_SPAN,
    followsPlayhead: Boolean = true,
    haptic: MeeshyTimelineFriseHaptic = MeeshyTimelineFriseHaptic.Standard,
    onEditingChanged: ((MeeshyTimelineFrisePart, Boolean) -> Unit)? = null,
    enabled: Boolean = true,
    frozen: MeeshyTimelineFriseFrozen? = null,
    transport: (@Composable () -> Unit)? = null,
    empty: (@Composable () -> Unit)? = null,
    content: @Composable (MeeshyTimelineFriseTrack) -> Unit,
) {
    assert(minimumSpan > 0) { "MeeshyTimelineFrise : l'écart plancher entre deux poignées est obligatoire et positif" }
    val tone = LocalMeeshyGlassTone.current
    val themeInk = MeeshyTheme.tokens.textPrimary
    val density = LocalDensity.current
    val view = LocalView.current
    val haptics = rememberMeeshyHaptics()
    val interfaceDirection = LocalLayoutDirection.current
    val controller = remember { FriseController() }
    val rule = remember(duration, minimumSpan) { MeeshyTimelineFriseRule.of(duration, minimumSpan) }
    val options = FriseOptions(
        snapping = snapping,
        step = if (step > 0 && step.isFinite()) step else MeeshyTimelineFriseInteraction.DEFAULT_STEP,
        minimumVisibleSpan = if (minimumVisibleSpan > 0 && minimumVisibleSpan.isFinite()) minimumVisibleSpan else MeeshyTimelineFriseViewport.DEFAULT_MINIMUM_SPAN,
        followsPlayhead = followsPlayhead,
        haptic = haptic,
    )
    controller.inputs = FriseInputs(
        names = names,
        tracks = tracks,
        rule = rule,
        selectedId = selectedId,
        options = options,
        calls = FriseCalls(onSelect, onSeek, onWindowCommit, onKeyframe, onEditingChanged),
        timeText = timeText,
        playhead = playhead,
        frozen = frozen,
        isEnabled = enabled,
        density = density.density,
        lightHaptic = { haptics.light() },
        announce = { view.announceForAccessibility(it) },
    )

    val held = controller.currentHeld
    val visible = controller.visible
    val isFrozen = controller.held != null || controller.isPinching
    val hasSelection = selectedId != null && tracks.any { it.id == selectedId }
    val recipe = MeeshyTimelineFriseRecipe.resolve(
        tone = tone,
        isEnabled = enabled,
        held = held?.part,
        isSnapped = held?.preview?.isSnapped ?: false,
        isZoomed = visible.isZoomed(rule.duration),
        hasSelection = hasSelection,
    )
    val canZoom = controller.canZoom
    val contentHolder = remember { FriseContentHolder(content) }
    if (!isFrozen) contentHolder.content = content

    DisposableEffect(controller) {
        onDispose {
            controller.cancelHeld()
            controller.endScrub()
        }
    }
    val follows = followsPlayhead && playhead != null && controller.viewport != null
    val latestPlayhead = rememberUpdatedState(playhead)
    LaunchedEffect(follows) {
        if (follows) {
            snapshotFlow { latestPlayhead.value?.invoke() }.collect { time -> if (time != null) controller.turnPage(time) }
        }
    }

    val hint = if (recipe.isZoomed || !canZoom) null else names.zoomHint
    Column(
        modifier = modifier
            .alpha(recipe.contentOpacity)
            .semantics {
                contentDescription = names.frise
                isTraversalGroup = true
                if (canZoom) {
                    customActions = listOf(
                        CustomAccessibilityAction(names.zoomIn) { controller.zoom(MeeshyTimelineFriseCommand.ZoomIn); true },
                        CustomAccessibilityAction(names.zoomOut) { controller.zoom(MeeshyTimelineFriseCommand.ZoomOut); true },
                    )
                }
            },
    ) {
        if (transport != null || hint != null) {
            FriseTopLine(
                transport = transport,
                hint = hint?.let { text -> { FriseZoomHint(text, recipe, themeInk) } },
            )
            Spacer(Modifier.height(MeeshyTimelineFriseRecipe.TOP_LINE_GAP))
        }
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            FriseTimeArea(
                controller = controller,
                recipe = recipe,
                themeInk = themeInk,
                canZoom = canZoom,
                isFrozen = isFrozen,
                content = contentHolder.content,
                empty = empty?.let { slot -> { CompositionLocalProvider(LocalLayoutDirection provides interfaceDirection) { slot() } } },
            )
        }
    }
}

/** Le dernier instant accroché, gardé le temps que la ligne s'efface : lu et écrit à la composition seulement. */
private class FriseSnapMemory {
    var time: Double? = null
}

/** La fermeture de contenu de l'hôte, figée tant qu'un geste dure : les rangées reçoivent la MÊME instance et ne la relancent pas. */
private class FriseContentHolder(var content: @Composable (MeeshyTimelineFriseTrack) -> Unit)

@Composable
private fun FriseTimeArea(
    controller: FriseController,
    recipe: MeeshyTimelineFriseRecipe,
    themeInk: Color,
    canZoom: Boolean,
    isFrozen: Boolean,
    content: @Composable (MeeshyTimelineFriseTrack) -> Unit,
    empty: (@Composable () -> Unit)?,
) {
    val inputs = controller.inputs
    val density = LocalDensity.current
    val reduceMotion = LocalReduceMotion.current
    val visible = controller.visible
    val inset = MeeshyTimelineFriseRecipe.TIME_INSET
    BoxWithConstraints(
        Modifier
            .fillMaxWidth()
            .friseZoomTouch(
                enabled = canZoom,
                onBegin = controller::pinchBegin,
                onScale = controller::pinchScale,
                onEnd = controller::pinchEnd,
            ),
    ) {
        controller.laneWidthPx = maxOf(0f, constraints.maxWidth - with(density) { inset.toPx() })
        val laneWidth = maxWidth - inset
        Column {
            FriseRuler(
                viewport = visible,
                duration = inputs.rule.duration,
                recipe = recipe.copy(heldPart = null, isSnapped = false, hasSelection = false),
                themeInk = themeInk,
                laneWidth = laneWidth,
                canSeek = inputs.calls.onSeek != null,
                step = inputs.options.step,
                names = inputs.names,
                timeText = inputs.timeText,
                playhead = inputs.playhead,
                controller = controller,
                modifier = Modifier.padding(start = inset),
            )
            if (inputs.tracks.isEmpty()) {
                empty?.let { Box(Modifier.fillMaxWidth()) { it() } }
            } else {
                inputs.tracks.forEach { track ->
                    key(track.id) {
                        val words = remember(track, inputs.timeText) { FriseRowWords.of(track, inputs.timeText) }
                        FriseRow(
                            model = rowModel(controller, track, words, recipe, themeInk, isFrozen),
                            names = inputs.names,
                            controller = controller,
                            content = content,
                        )
                    }
                }
            }
        }
        FriseSnapGuide(controller, recipe, themeInk, laneWidthPx = controller.laneWidthPx, reduceMotion = reduceMotion, modifier = Modifier.matchParentSize())
        FrisePlayhead(controller, recipe, visible, Modifier.matchParentSize())
    }
}

/**
 * Ce que le lecteur d'écran dit d'une piste, formaté par l'hôte UNE fois par piste et par `timeText` : la frise se recompose à
 * chaque image d'un glissé, et ces mots ne changent pas pendant qu'il dure.
 */
private class FriseRowWords(val value: String, val keyframeNames: List<String>) {
    companion object {
        fun of(track: MeeshyTimelineFriseTrack, timeText: (Double, MeeshyTimelineFriseTimeStyle) -> String): FriseRowWords =
            FriseRowWords(
                value = spokenValue(timeText, track),
                keyframeNames = track.keyframes.map { timeText(it.time, MeeshyTimelineFriseTimeStyle.Spoken) },
            )
    }
}

private fun rowModel(
    controller: FriseController,
    track: MeeshyTimelineFriseTrack,
    words: FriseRowWords,
    recipe: MeeshyTimelineFriseRecipe,
    themeInk: Color,
    isFrozen: Boolean,
): FriseRowModel {
    val inputs = controller.inputs
    val held = controller.currentHeld?.takeIf { it.trackId == track.id }
    val interaction = controller.interaction
    return FriseRowModel(
        track = track,
        shown = held?.preview?.range ?: track.range,
        viewport = controller.visible,
        recipe = recipe.copy(heldPart = held?.part, isSnapped = false),
        isSelected = track.id == inputs.selectedId,
        isAdjustable = interaction.isAdjustable(track),
        heldPart = held?.part,
        isFrozen = isFrozen,
        isEnabled = inputs.isEnabled,
        themeInk = themeInk,
        canTouchKeyframes = inputs.calls.onKeyframe != null,
        accessibilityValue = words.value,
        keyframeNames = words.keyframeNames,
    )
}

/** « début – fin », puis le détail de l'hôte. */
private fun spokenValue(timeText: (Double, MeeshyTimelineFriseTimeStyle) -> String, track: MeeshyTimelineFriseTrack): String {
    val window = timeText(track.range.start, MeeshyTimelineFriseTimeStyle.Spoken) + " – " +
        timeText(track.range.endInclusive, MeeshyTimelineFriseTimeStyle.Spoken)
    val detail = track.detail?.takeIf { it.isNotEmpty() } ?: return window
    return "$window, $detail"
}

/**
 * La ligne d'accroche et son étiquette, au-dessus des pistes, sans jamais intercepter un toucher. Elle s'efface en 100 ms (d'un
 * coup sous « réduire les animations ») et garde le dernier instant accroché le temps de s'effacer.
 */
@Composable
private fun FriseSnapGuide(
    controller: FriseController,
    recipe: MeeshyTimelineFriseRecipe,
    themeInk: Color,
    laneWidthPx: Float,
    reduceMotion: Boolean,
    modifier: Modifier,
) {
    val inputs = controller.inputs
    val visible = controller.visible
    val snapped = controller.currentHeld?.preview?.snappedTime
    val memory = remember { FriseSnapMemory() }
    if (recipe.isSnapped && snapped != null) memory.time = snapped
    val shown = recipe.isSnapped && snapped != null && visible.isShowing(snapped)
    val fade = animateFloatAsState(
        targetValue = if (shown) 1f else 0f,
        animationSpec = if (reduceMotion) snap() else tween(MeeshyTimelineFriseRecipe.SNAP_FADE_MILLIS),
        label = "friseSnap",
    )
    val time = memory.time
    if (time == null || fade.value <= 0f || !visible.isShowing(time)) return
    val density = LocalDensity.current
    val inset = with(density) { MeeshyTimelineFriseRecipe.TIME_INSET.toPx() }
    val x = inset + visible.fraction(time).toFloat() * laneWidthPx
    Canvas(modifier.semantics { testTag = MeeshyTimelineFriseTags.SNAP_LINE }) { drawFriseSnapLine(recipe, themeInk, x, fade.value) }
    val text = inputs.timeText(time, MeeshyTimelineFriseTimeStyle.Snap)
    if (text.isNotEmpty()) {
        Box(
            modifier
                .graphicsLayer { alpha = fade.value }
                .layout { measurable, constraints ->
                    val placeable = measurable.measure(Constraints())
                    val right = inset + laneWidthPx
                    val left = (x - placeable.width / 2f).coerceIn(inset, maxOf(inset, right - placeable.width))
                    layout(constraints.maxWidth, placeable.height) { placeable.place(left.roundToInt(), 0) }
                },
        ) { FriseSnapLabel(text, recipe) }
    }
}

/** La tête : seule couche à lire l'horloge, au dessin ; hors de la fenêtre visible, elle n'est pas dessinée. */
@Composable
private fun FrisePlayhead(
    controller: FriseController,
    recipe: MeeshyTimelineFriseRecipe,
    visible: MeeshyTimelineFriseViewport,
    modifier: Modifier,
) {
    val playhead = controller.inputs.playhead ?: return
    Canvas(modifier.semantics { testTag = MeeshyTimelineFriseTags.PLAYHEAD }) {
        val place = visible.fraction(playhead())
        if (place < 0.0 || place > 1.0) return@Canvas
        val top = (MeeshyTimelineFriseRecipe.RULER_HEIGHT - MeeshyTimelineFriseRecipe.RULER_DRAWN_HEIGHT).toPx() / 2 - MeeshyTimelineFriseRecipe.PLAYHEAD_OVERFLOW.toPx()
        val x = MeeshyTimelineFriseRecipe.TIME_INSET.toPx() + place.toFloat() * controller.laneWidthPx
        drawFrisePlayhead(recipe, x, top, size.height)
    }
}

/**
 * La ligne du haut : l'emplacement `transport` à l'hôte et l'invite muette, en haut à droite tant qu'on n'a pas zoomé. L'invite
 * cède sa place avant `transport` quand la police grandit ; elle suit le sens de l'interface.
 */
@Composable
private fun FriseTopLine(transport: (@Composable () -> Unit)?, hint: (@Composable () -> Unit)?, modifier: Modifier = Modifier) {
    Layout(
        content = {
            transport?.let { Box { it() } }
            hint?.let { Box { it() } }
        },
        modifier = modifier.fillMaxWidth(),
    ) { measurables, constraints ->
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val hasTransport = transport != null
        val transportMeasurable = if (hasTransport) measurables[0] else null
        val hintMeasurable = if (hint != null) measurables[if (hasTransport) 1 else 0] else null
        val gap = MeeshyTimelineFriseRecipe.TOP_LINE_GAP.roundToPx()
        val transportPlaceable = transportMeasurable?.measure(loose)
        val hintWidth = hintMeasurable?.maxIntrinsicWidth(constraints.maxHeight) ?: 0
        val used = (transportPlaceable?.width ?: 0) + gap + hintWidth
        val hintPlaceable = if (hintMeasurable != null && (transportPlaceable == null || used <= constraints.maxWidth)) {
            hintMeasurable.measure(loose.copy(maxWidth = minOf(loose.maxWidth, hintWidth.coerceAtLeast(0))))
        } else {
            null
        }
        val height = maxOf(transportPlaceable?.height ?: 0, hintPlaceable?.height ?: 0)
        layout(constraints.maxWidth, height) {
            transportPlaceable?.placeRelative(0, (height - transportPlaceable.height) / 2)
            hintPlaceable?.placeRelative(constraints.maxWidth - hintPlaceable.width, (height - hintPlaceable.height) / 2)
        }
    }
}
