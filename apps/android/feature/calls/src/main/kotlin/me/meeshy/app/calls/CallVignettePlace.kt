package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector2D
import androidx.compose.animation.core.VectorConverter
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.ui.geometry.Offset
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallVignetteGlide
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.ui.theme.MeeshyMotion

/** La raideur de Spring.StiffnessMediumLow (400), dite en réponse iOS : (2π / 0,314)² ≈ 400. */
private const val GLIDE_RESPONSE = 0.314f

/**
 * #26108 — la place de la vignette, son glissé et son lancer : où elle est ([position], en px), d'où le doigt l'a
 * prise et jusqu'où il l'a menée. Au lâcher, l'élan la fait glisser puis la pose au bord le plus proche
 * ([CallVignetteGlide]) et l'hôte garde la place.
 */
@Stable
internal class CallVignettePlace(
    placement: CallVignettePlacement,
    private val scope: CoroutineScope,
    private val stage: State<CallVignetteStage>,
) {
    val position: Animatable<Offset, AnimationVector2D> = stage.value.let { now ->
        val rest = now.bounds.rest(placement.trailing, placement.verticalFraction * now.containerHeight)
        Animatable(Offset(rest.x, rest.y), Offset.VectorConverter)
    }

    /** Lus au geste seulement, jamais à la composition : de simples champs. */
    var finger: Offset = Offset.Zero
        private set
    var start: Offset = Offset.Zero
        private set

    val travelledX: Float get() = finger.x - start.x

    fun grab() {
        finger = position.value
        start = position.value
    }

    fun carry(amount: Offset): Offset {
        finger += amount
        return finger
    }

    suspend fun follow(shown: Offset) {
        position.snapTo(shown)
    }

    /** Les bornes ont changé (taille, rotation) : la vignette y rentre, sans que la place gardée par l'hôte bouge. */
    suspend fun keepInside() {
        val now = stage.value
        val kept = CallVignetteGlide.landing(position.value.x, position.value.y, 0f, 0f, now.bounds, now.maxGlide)
        position.snapTo(Offset(kept.x, kept.y))
    }

    fun settle(velocity: Offset) {
        val now = stage.value
        val landing = CallVignetteGlide.landing(
            position.value.x,
            position.value.y,
            velocity.x,
            velocity.y,
            now.bounds,
            now.maxGlide,
        )
        now.onPlaced(CallVignettePlacement(landing.x > now.bounds.minX, landing.y / now.containerHeight))
        move(Offset(landing.x, landing.y), velocity)
    }

    /** La forme se pose contre un bord à la hauteur du doigt, rangée en pilule ou non, et l'hôte garde la place. */
    fun restOnSide(trailing: Boolean, pinned: Boolean) {
        val now = stage.value
        val rest = now.bounds.rest(trailing, finger.y)
        now.onPlaced(CallVignettePlacement(trailing, rest.y / now.containerHeight, pinned))
        move(Offset(rest.x, rest.y))
    }

    private fun move(target: Offset, velocity: Offset = Offset.Zero) {
        val reduceMotion = stage.value.reduceMotion
        scope.launch {
            if (reduceMotion) {
                position.snapTo(target)
            } else {
                position.animateTo(
                    target,
                    MeeshyMotion.springFor(response = GLIDE_RESPONSE, dampingFraction = CallVignetteGlide.DAMPING),
                    initialVelocity = velocity,
                )
            }
        }
    }
}
