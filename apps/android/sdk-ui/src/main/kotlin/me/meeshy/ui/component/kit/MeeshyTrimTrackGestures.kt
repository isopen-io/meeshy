package me.meeshy.ui.component.kit

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.changedToUp
import kotlin.math.abs
import kotlinx.coroutines.withTimeoutOrNull

/** Ce que le doigt a posé sous lui : une poignée, la tête, ou la piste (un toucher y pose la tête). */
private sealed interface Hit {
    data class Handle(val part: MeeshyTrimTrackPart) : Hit

    data object Playhead : Hit

    data object Bed : Hit
}

private enum class Outcome { Pending, Drag, Precision, Vertical, Cancelled }

private class Pointer(val density: Float, val touchSlop: Float) {
    val dragThreshold: Float = MeeshyTrimTrackRecipe.DRAG_THRESHOLD_DP * density
    val holdSlop: Float = MeeshyTrimTrackRecipe.HOLD_SLOP_DP * density
    val reach: Float = MeeshyTrimTrackRecipe.HIT_WIDTH_DP / 2f
}

/**
 * Les gestes de la piste, UNE boucle pour toute la surface : la poignée sous le doigt garde le geste (elle passe avant la
 * tête, qui passe avant la piste). Une poignée : glisser dès 2 dp à l'horizontale, ou appui long de 0,4 s pour la précision.
 * Un glissé vertical n'est jamais consommé : il reste à l'hôte. La paire `onEditingChanged` se ferme toujours, même si la
 * boucle est annulée.
 */
internal suspend fun PointerInputScope.trimTrackGestures(session: MeeshyTrimTrackSession) {
    val pointer = Pointer(density = density, touchSlop = viewConfiguration.touchSlop)
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        try {
            when (val hit = session.hit(down.position.x / pointer.density, pointer.reach)) {
                is Hit.Handle -> handleGesture(session, pointer, hit.part, down)
                Hit.Playhead -> playheadGesture(session, pointer, down)
                Hit.Bed -> bedTap(session, pointer, down)
            }
        } finally {
            session.finish()
        }
    }
}

/** Le survol au pointeur (souris, stylet) : la prise de la poignée survolée passe de 18 à 22. Le doigt n'y est jamais. */
internal suspend fun PointerInputScope.trimTrackHover(session: MeeshyTrimTrackSession) {
    val reach = MeeshyTrimTrackRecipe.HIT_WIDTH_DP / 2f
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent()
            val change = event.changes.firstOrNull() ?: continue
            if (change.type != PointerType.Mouse && change.type != PointerType.Stylus) continue
            session.hovered = when (event.type) {
                PointerEventType.Exit -> null
                PointerEventType.Move, PointerEventType.Enter -> (session.hit(change.position.x / density, reach) as? Hit.Handle)?.part
                else -> session.hovered
            }
        }
    }
}

private fun MeeshyTrimTrackSession.hit(xDp: Float, reach: Float): Hit {
    val live = inputs
    val geometry = live.geometry
    val range = live.range
    if (live.interaction.rule.canTrim) {
        val half = MeeshyTrimTrackRecipe.HANDLE_WIDTH_DP / 2f
        val startCentre = geometry.x(range.start) - half
        val endCentre = geometry.x(range.endInclusive) + half
        val nearStart = abs(xDp - startCentre)
        val nearEnd = abs(xDp - endCentre)
        if (minOf(nearStart, nearEnd) <= reach) {
            return Hit.Handle(if (nearStart <= nearEnd) MeeshyTrimTrackPart.Start else MeeshyTrimTrackPart.End)
        }
    }
    val head = live.playhead
    if (head != null && live.interaction.canSeek && live.interaction.isEnabled) {
        val shown = live.interaction.rule.playhead(head(), range, live.interaction.selection)
        if (abs(xDp - geometry.x(shown)) <= reach) return Hit.Playhead
    }
    return Hit.Bed
}

private suspend fun AwaitPointerEventScope.handleGesture(
    session: MeeshyTrimTrackSession,
    pointer: Pointer,
    part: MeeshyTrimTrackPart,
    down: PointerInputChange,
) {
    val interaction = session.inputs.interaction
    if (!interaction.isEnabled || !interaction.rule.canTrim) return
    val canMagnify = session.inputs.precision == MeeshyTrimTrackPrecision.Loupe
    val slop = if (canMagnify) pointer.holdSlop else pointer.dragThreshold
    var outcome = Outcome.Pending
    var latest = down
    val settled = withTimeoutOrNull(if (canMagnify) MeeshyTrimTrackRecipe.HOLD_MILLIS else Long.MAX_VALUE) {
        while (outcome == Outcome.Pending) {
            val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id }
            if (change == null || !change.pressed || change.isConsumed) {
                outcome = Outcome.Cancelled
            } else {
                latest = change
                val delta = change.position - down.position
                if (delta.getDistance() > slop) outcome = if (abs(delta.y) > abs(delta.x)) Outcome.Vertical else Outcome.Drag
            }
        }
        Unit
    }
    if (settled == null && outcome == Outcome.Pending) outcome = Outcome.Precision
    when (outcome) {
        Outcome.Drag -> coarseDrag(session, pointer, part, down, latest)
        Outcome.Precision -> preciseDrag(session, pointer, part, latest)
        else -> Unit
    }
}

/** Le doigt suit la poignée : l'instant visé est celui de départ plus la course, mesurée depuis le contact. */
private suspend fun AwaitPointerEventScope.coarseDrag(
    session: MeeshyTrimTrackSession,
    pointer: Pointer,
    part: MeeshyTrimTrackPart,
    down: PointerInputChange,
    first: PointerInputChange,
) {
    session.held = part
    val origin = session.time(part)
    var change: PointerInputChange? = first
    while (change != null) {
        val pointsPerSecond = session.inputs.geometry.pointsPerSecond
        if (pointsPerSecond > 0f) {
            val travelled = (change.position.x - down.position.x) / pointer.density
            session.follow(part, origin + (travelled / pointsPerSecond).toDouble())
        }
        change.consume()
        change = nextChange(down)
    }
}

/** La précision : le doigt AMÈNE l'instant sous un trait fixe, on ne le vise pas. La course se lit à l'échelle de la loupe. */
private suspend fun AwaitPointerEventScope.preciseDrag(
    session: MeeshyTrimTrackSession,
    pointer: Pointer,
    part: MeeshyTrimTrackPart,
    start: PointerInputChange,
) {
    val rule = session.inputs.interaction.rule
    session.beginPrecision(part)
    val origin = session.time(part)
    var change: PointerInputChange? = nextChange(start)
    while (change != null) {
        val pointsPerSecond = session.inputs.geometry.pointsPerSecond
        if (pointsPerSecond > 0f) {
            val travelled = (change.position.x - start.position.x) / pointer.density
            session.follow(part, rule.preciseTime(origin, travelled, rule.preciseScale(pointsPerSecond)))
        }
        change.consume()
        change = nextChange(start)
    }
}

/** Le prochain état du doigt suivi, ou rien s'il s'est levé ou si quelqu'un d'autre a pris le geste. */
private suspend fun AwaitPointerEventScope.nextChange(tracked: PointerInputChange): PointerInputChange? {
    val change = awaitPointerEvent().changes.firstOrNull { it.id == tracked.id } ?: return null
    return if (!change.pressed || change.isConsumed) null else change
}

/** La tête : un toucher la pose ailleurs, un glissé la suit (`onSeek` à chaque image), un glissé vertical reste à l'hôte. */
private suspend fun AwaitPointerEventScope.playheadGesture(
    session: MeeshyTrimTrackSession,
    pointer: Pointer,
    down: PointerInputChange,
) {
    val current = session.inputs.playhead?.invoke() ?: return
    var latest: PointerInputChange? = down
    while (latest != null) {
        val delta = latest.position - down.position
        if (abs(delta.x) > pointer.dragThreshold && abs(delta.x) >= abs(delta.y)) break
        if (abs(delta.y) > pointer.touchSlop && abs(delta.y) > abs(delta.x)) return
        val next = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: return
        if (next.changedToUp()) return session.tap(next.position.x / pointer.density)
        if (!next.pressed || next.isConsumed) return
        latest = next
    }
    if (latest == null) return
    session.held = MeeshyTrimTrackPart.Playhead
    val pointsPerSecond = session.inputs.geometry.pointsPerSecond
    var change: PointerInputChange? = latest
    while (change != null) {
        if (pointsPerSecond > 0f) {
            val travelled = (change.position.x - down.position.x) / pointer.density
            session.followPlayhead(current + (travelled / pointsPerSecond).toDouble())
        }
        change.consume()
        change = nextChange(down)
    }
}

/** Toucher la piste : la tête s'y pose. Un doigt qui glisse au-delà de la pente système n'a pas touché. */
private suspend fun AwaitPointerEventScope.bedTap(
    session: MeeshyTrimTrackSession,
    pointer: Pointer,
    down: PointerInputChange,
) {
    if (!session.inputs.interaction.canSeek) return
    while (true) {
        val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: return
        if (change.isConsumed || (change.position - down.position).getDistance() > pointer.touchSlop) return
        if (change.changedToUp()) return session.tap(change.position.x / pointer.density)
        if (!change.pressed) return
    }
}

private fun MeeshyTrimTrackSession.tap(xDp: Float) {
    val live = inputs
    play(live.interaction.tap(live.geometry.time(atX = xDp), live.range))
}

