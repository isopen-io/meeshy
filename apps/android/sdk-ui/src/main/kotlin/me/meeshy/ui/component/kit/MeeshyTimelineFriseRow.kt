package me.meeshy.ui.component.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import me.meeshy.ui.accessibility.LocalReduceMotion

/** Ce qu'une rangée dessine : sa piste, la fenêtre montrée (l'aperçu local pendant un geste), et ce que la sélection et le geste lui accordent. */
@Immutable
internal data class FriseRowModel(
    val track: MeeshyTimelineFriseTrack,
    val shown: ClosedRange<Double>,
    val viewport: MeeshyTimelineFriseViewport,
    val recipe: MeeshyTimelineFriseRecipe,
    val isSelected: Boolean,
    val isAdjustable: Boolean,
    val heldPart: MeeshyTimelineFrisePart?,
    val isFrozen: Boolean,
    val isEnabled: Boolean,
    val themeInk: Color,
    val canTouchKeyframes: Boolean,
    val accessibilityValue: String,
    val keyframeNames: List<String>,
)

/**
 * **Une rangée de 48 dp** : le couloir d'icône, puis le lit de la piste, sa barre au contenu de l'hôte, et — choisie — ses
 * poignées et ses losanges. Un seul élément d'accessibilité, ses six pas nommés. Seule la rangée dont la valeur change se
 * recompose pendant un glissé, un pincement ou un tirage ; le contenu de l'hôte ([content]) y est figé par la frise.
 */
@Composable
internal fun FriseRow(
    model: FriseRowModel,
    names: MeeshyTimelineFriseNames,
    controller: FriseController,
    content: @Composable (MeeshyTimelineFriseTrack) -> Unit,
) {
    val track = model.track
    val recipe = model.recipe
    val ink = model.themeInk
    val density = LocalDensity.current
    val reduceMotion = LocalReduceMotion.current
    val touch = remember(controller) { FriseRowGesture(controller) }
    touch.model = model
    DisposableEffect(controller, track.id) { onDispose { controller.dragCancelled(touch.model.track) } }

    val selection = animateFloatAsState(
        targetValue = if (model.isSelected) 1f else 0f,
        animationSpec = if (reduceMotion) snap() else tween(MeeshyTimelineFriseRecipe.SELECTION_FADE_MILLIS),
        label = "friseSelection",
    )
    val dimming = animateFloatAsState(
        targetValue = recipe.barOpacity(model.isSelected),
        animationSpec = if (reduceMotion) snap() else tween(MeeshyTimelineFriseRecipe.SELECTION_FADE_MILLIS),
        label = "friseDimming",
    )
    val settle = if (reduceMotion || model.isFrozen) snap() else tween<Float>(MeeshyTimelineFriseRecipe.SETTLE_MILLIS)
    val shownStart = animateFloatAsState(model.shown.start.toFloat(), settle, label = "friseStart")
    val shownEnd = animateFloatAsState(model.shown.endInclusive.toFloat(), settle, label = "friseEnd")

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(MeeshyTimelineFriseRecipe.ROW_HEIGHT)
            .then(
                if (model.isEnabled) {
                    Modifier.friseRowTouch(
                        target = touch::target,
                        touch = touch,
                        originPx = with(density) { MeeshyTimelineFriseRecipe.TIME_INSET.toPx() },
                        dragThresholdPx = with(density) { MeeshyTimelineFriseRecipe.DRAG_THRESHOLD.toPx() },
                        panThresholdPx = with(density) { MeeshyTimelineFriseRecipe.PAN_THRESHOLD.toPx() },
                    )
                } else {
                    Modifier
                },
            )
            .onKeyEvent { event -> friseCommand(event)?.let { controller.command(track, MeeshyTimelineFrisePart.Move, it); true } ?: false }
            .focusable(model.isEnabled)
            .onFocusChanged { state ->
                if (state.isFocused) controller.focus = FriseFocus.Track(track.id)
                else if (controller.focus == FriseFocus.Track(track.id)) controller.focus = null
            }
            .drawBehind {
                if (controller.showsFocus && controller.focus == FriseFocus.Track(track.id)) {
                    drawRoundRect(
                        color = recipe.focusColor(ink),
                        cornerRadius = CornerRadius(MeeshyTimelineFriseRecipe.RADIUS.toPx()),
                        style = Stroke(MeeshyTimelineFriseRecipe.FOCUS_RING_WIDTH.toPx()),
                    )
                }
            }
            .friseRowSemantics(model, names, controller),
        horizontalArrangement = Arrangement.spacedBy(MeeshyTimelineFriseRecipe.LANE_GAP),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(MeeshyTimelineFriseRecipe.LANE_WIDTH), contentAlignment = Alignment.Center) {
            Icon(
                imageVector = track.icon,
                contentDescription = null,
                modifier = Modifier.size(MeeshyTimelineFriseRecipe.ICON_SIZE),
                tint = recipe.iconColor(ink),
            )
        }
        BoxWithConstraints(Modifier.weight(1f).height(MeeshyTimelineFriseRecipe.ROW_HEIGHT)) {
            val widthPx = constraints.maxWidth.toFloat()
            touch.widthPx = widthPx
            touch.density = density.density
            val barHeight = MeeshyTimelineFriseRecipe.barHeight(track.height)
            val barHeightPx = with(density) { barHeight.toPx() }
            val rowHeightPx = with(density) { MeeshyTimelineFriseRecipe.ROW_HEIGHT.toPx() }
            val handleWidthPx = with(density) { MeeshyTimelineFriseRecipe.HANDLE_WIDTH.toPx() }
            val place = FriseBarPlace(model.viewport, widthPx, handleWidthPx / 2, shownStart, shownEnd)
            touch.place = place
            val shape = RoundedCornerShape(MeeshyTimelineFriseRecipe.RADIUS)

            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .drawWithContent {
                        val halo = MeeshyTimelineFriseRecipe.HALO_RADIUS.toPx()
                        clipRect(left = 0f, top = -halo, right = size.width, bottom = size.height + halo) {
                            this@drawWithContent.drawContent()
                        }
                    },
            ) {
                Box(
                    Modifier
                        .align(Alignment.CenterStart)
                        .fillMaxWidth()
                        .height(barHeight)
                        .background(recipe.bedColor(ink), shape),
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .layout { measurable, constraints ->
                            val drawnStart = place.start.coerceIn(-BAR_OVERFLOW_PX, widthPx + BAR_OVERFLOW_PX)
                            val drawnEnd = place.end.coerceIn(-BAR_OVERFLOW_PX, widthPx + BAR_OVERFLOW_PX)
                            val drawnWidth = maxOf(handleWidthPx / 2, drawnEnd - drawnStart)
                            val placeable = measurable.measure(
                                Constraints.fixed(drawnWidth.roundToInt().coerceAtLeast(0), barHeightPx.roundToInt()),
                            )
                            layout(constraints.maxWidth, constraints.maxHeight) {
                                placeable.place(drawnStart.roundToInt(), ((rowHeightPx - barHeightPx) / 2).roundToInt())
                            }
                        },
                ) {
                    Box(
                        Modifier
                            .fillMaxSize()
                            .graphicsLayer { alpha = dimming.value }
                            .friseBarChrome(recipe) { selection.value },
                    ) {
                        Box(Modifier.fillMaxSize().clip(shape).clearAndSetSemantics {}) { FriseBarContent(track, content) }
                    }
                }
                if (model.isSelected) FriseKeyframes(model, widthPx, rowHeightPx, shownStart)
                if (model.isSelected && model.isAdjustable) {
                    FriseHandles(model, controller, place, barHeightPx, rowHeightPx)
                }
            }
        }
    }
}

/**
 * Ce que la barre garde de part et d'autre de la rangée quand le zoom la déborde : une contrainte de mise en page ne représente
 * pas une largeur sans borne, et ce qui est hors de la rangée est rogné de toute façon.
 */
private const val BAR_OVERFLOW_PX = 4000f

/**
 * Où la barre se pose, en pixels de la rangée, LU aux phases de mise en page, de dessin et du doigt — jamais à la composition :
 * la fenêtre qui se pose en 200 ms (l'hôte qui annule) replace la barre et ses poignées sans recomposer la rangée.
 */
internal class FriseBarPlace(
    private val viewport: MeeshyTimelineFriseViewport,
    private val widthPx: Float,
    private val minimumWidthPx: Float,
    private val shownStart: State<Float>,
    private val shownEnd: State<Float>,
) {
    val start: Float get() = viewport.fraction(shownStart.value.toDouble()).toFloat() * widthPx

    val end: Float get() = viewport.fraction(shownEnd.value.toDouble()).toFloat() * widthPx

    val width: Float get() = maxOf(minimumWidthPx, end - start)
}

/** Le contenu de l'hôte : sa clé est la piste, pas la fenêtre en cours — la frise lui rend la MÊME fermeture tant qu'un geste dure. */
@Composable
private fun FriseBarContent(track: MeeshyTimelineFriseTrack, content: @Composable (MeeshyTimelineFriseTrack) -> Unit) {
    content(track)
}

/** Les losanges de la piste choisie : ils suivent la barre déplacée et s'effacent pendant qu'une poignée est tenue. */
@Composable
private fun FriseKeyframes(model: FriseRowModel, widthPx: Float, rowHeightPx: Float, shownStart: State<Float>) {
    val recipe = model.recipe
    Box(
        Modifier.fillMaxSize().clearAndSetSemantics {}.drawBehind {
            if (recipe.keyframeOpacity <= 0f) return@drawBehind
            val shift = shownStart.value - model.track.range.start
            val size = MeeshyTimelineFriseRecipe.KEYFRAME_SIZE.toPx()
            val border = MeeshyTimelineFriseRecipe.KEYFRAME_BORDER.toPx()
            model.track.keyframes.forEach { key ->
                val place = model.viewport.fraction(key.time + shift)
                if (place in 0.0..1.0) {
                    drawFriseDiamond(recipe, Offset(place.toFloat() * widthPx, rowHeightPx / 2), size, border)
                }
            }
        },
    )
}

/** Les deux poignées de la piste choisie : un trait de 10 dans les bouts de la barre, une cible de 48 dp de haut dont 30 hors de la barre. */
@Composable
private fun FriseHandles(
    model: FriseRowModel,
    controller: FriseController,
    place: FriseBarPlace,
    barHeightPx: Float,
    rowHeightPx: Float,
) {
    val density = LocalDensity.current
    val outsidePx = with(density) { (MeeshyTimelineFriseRule.HANDLE_OUTSIDE.dp + MeeshyTimelineFriseRecipe.HANDLE_REACH).toPx() }
    val handleWidthPx = with(density) { MeeshyTimelineFriseRecipe.HANDLE_WIDTH.toPx() }
    val insidePx = { with(density) { MeeshyTimelineFriseRule.handleZone(place.width / density.density).inside.dp.toPx() } }
    val top = ((rowHeightPx - barHeightPx) / 2)
    listOf(MeeshyTimelineFrisePart.Start, MeeshyTimelineFrisePart.End).forEach { part ->
        val isStart = part == MeeshyTimelineFrisePart.Start
        Box(
            Modifier
                .layout { measurable, constraints ->
                    val inside = insidePx()
                    val left = if (isStart) place.start - outsidePx else place.start + place.width - inside
                    val placeable = measurable.measure(
                        Constraints.fixed(
                            constraints.constrainWidth((inside + outsidePx).roundToInt()),
                            constraints.constrainHeight(rowHeightPx.roundToInt()),
                        ),
                    )
                    layout(placeable.width, placeable.height) { placeable.place(left.roundToInt(), 0) }
                }
                .semantics { testTag = if (isStart) MeeshyTimelineFriseTags.HANDLE_START else MeeshyTimelineFriseTags.HANDLE_END }
                .onKeyEvent { event -> friseCommand(event)?.let { controller.command(model.track, part, it); true } ?: false }
                .focusable(model.isEnabled)
                .onFocusChanged { state ->
                    if (state.isFocused) controller.focus = FriseFocus.Handle(model.track.id, part)
                    else if (controller.focus == FriseFocus.Handle(model.track.id, part)) controller.focus = null
                }
                .drawBehind {
                    val ring = controller.showsFocus && controller.focus == FriseFocus.Handle(model.track.id, part)
                    val shapeLeft = if (isStart) outsidePx else insidePx() - handleWidthPx
                    translate(0f, top) {
                        drawFriseHandle(model.recipe, shapeLeft, barHeightPx, ring, model.recipe.focusColor(model.themeInk))
                    }
                },
        )
    }
}

/**
 * L'élément unique d'une piste : son nom, sa fenêtre dite, son état choisi, l'activation, les six pas nommés d'une piste
 * réglable, et — sur la piste choisie dont l'hôte écoute les images clés — un pas par losange. Les poignées dessinées, le
 * contenu de l'hôte et l'icône sont masqués.
 */
private fun Modifier.friseRowSemantics(model: FriseRowModel, names: MeeshyTimelineFriseNames, controller: FriseController): Modifier =
    clearAndSetSemantics {
        val track = model.track
        contentDescription = track.name
        stateDescription = model.accessibilityValue
        selected = model.isSelected
        role = Role.Button
        if (!model.isEnabled) disabled()
        onClick { controller.activate(track); true }
        val nudges = if (model.isAdjustable) MeeshyTimelineFriseNudge.entries else emptyList()
        val keys = if (model.isSelected && model.canTouchKeyframes) track.keyframes.zip(model.keyframeNames) else emptyList()
        customActions = nudges.map { step ->
            CustomAccessibilityAction(step.name(names)) { controller.nudge(track, step); true }
        } + keys.map { (key, name) ->
            CustomAccessibilityAction(name) { controller.keyframe(track, key); true }
        }
    }

/** Le doigt d'une rangée : élit la cible à la pose (poignée, barre ou fond) et rend ses gestes à la frise. */
internal class FriseRowGesture(private val controller: FriseController) : FriseRowTouch {
    lateinit var model: FriseRowModel
    lateinit var place: FriseBarPlace
    var widthPx: Float = 0f
    var density: Float = 1f

    override val isPinching: Boolean get() = controller.isPinching

    override val canPan: Boolean get() = controller.viewport != null

    private fun time(x: Float): Double = if (widthPx > 0f) model.viewport.time(x.toDouble() / widthPx) else model.viewport.start

    fun target(x: Float): FriseTouchTarget {
        val barStart = place.start
        val barEnd = barStart + place.width
        val zone = MeeshyTimelineFriseRule.handleZone((barEnd - barStart) / density)
        val inside = zone.inside * density
        val outside = (zone.outside + MeeshyTimelineFriseRecipe.HANDLE_REACH.value) * density
        return when {
            model.isSelected && model.isAdjustable && x >= barStart - outside && x <= barStart + inside ->
                FriseTouchTarget.Part(MeeshyTimelineFrisePart.Start, isDraggable = true, tapTime = ::time)
            model.isSelected && model.isAdjustable && x >= barEnd - inside && x <= barEnd + outside ->
                FriseTouchTarget.Part(MeeshyTimelineFrisePart.End, isDraggable = true, tapTime = ::time)
            x < 0f -> FriseTouchTarget.Outside
            x in barStart..barEnd ->
                FriseTouchTarget.Part(MeeshyTimelineFrisePart.Move, isDraggable = model.isAdjustable, tapTime = ::time)
            else -> FriseTouchTarget.Bed(tapTime = ::time)
        }
    }

    override fun tap(time: Double) = controller.tap(model.track, time)

    override fun dragChanged(part: MeeshyTimelineFrisePart, translationX: Float, translationY: Float): Boolean =
        controller.dragChanged(model.track, part, translationX)

    override fun dragEnded() = controller.dragEnded(model.track)

    override fun dragCancelled() = controller.dragCancelled(model.track)

    override fun pan(translationX: Float) = controller.pan(translationX)

    override fun panEnded() = controller.panEnded()
}
