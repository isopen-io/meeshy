package me.meeshy.ui.component.viewer

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.animateTo
import androidx.compose.foundation.gestures.ScrollScope
import androidx.compose.foundation.gestures.TargetedFlingBehavior
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import kotlin.math.abs
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.motionSpec

/**
 * Le lancer du plein écran : au relâché, [PagerSwipeCommit] choisit la page — comptée depuis la page POSÉE
 * ([PagerState.settledPage]), jamais depuis celle que le doigt survole — puis le ressort d'iOS `pagerSettle`
 * (0,32 s, sans rebond) y amène le pager en reprenant la vitesse du doigt ; sous « Réduire les animations », il s'y pose.
 */
@Composable
internal fun rememberPagerSwipeCommitFling(state: PagerState): TargetedFlingBehavior {
    val flickVelocityPx = with(LocalDensity.current) { PagerSwipeCommit.FLICK_VELOCITY_DP * density }
    val reduce = LocalReduceMotion.current
    return remember(state, flickVelocityPx, reduce) {
        PagerSwipeCommitFling(state, flickVelocityPx, motionSpec(reduce, PAGER_SETTLE_RESPONSE, PAGER_SETTLE_DAMPING))
    }
}

private class PagerSwipeCommitFling(
    private val state: PagerState,
    private val flickVelocityPx: Float,
    private val settle: AnimationSpec<Float>,
) : TargetedFlingBehavior {

    override suspend fun ScrollScope.performFling(
        initialVelocity: Float,
        onRemainingDistanceUpdated: (Float) -> Unit,
    ): Float {
        val pageSize = (state.layoutInfo.pageSize + state.layoutInfo.pageSpacing).toFloat()
        if (pageSize <= 0f) return initialVelocity
        val origin = state.settledPage
        val position = state.currentPage + state.currentPageOffsetFraction
        val target = PagerSwipeCommit.targetIndex(
            current = origin,
            count = state.pageCount,
            translation = -(position - origin) * pageSize,
            velocity = -initialVelocity,
            pageWidth = pageSize,
            flickVelocity = flickVelocityPx,
        )
        val distance = (target - position) * pageSize
        onRemainingDistanceUpdated(distance)
        var travelled = 0f
        AnimationState(initialValue = 0f, initialVelocity = initialVelocity).animateTo(
            targetValue = distance,
            animationSpec = settle,
            sequentialAnimation = false,
        ) {
            val delta = value - travelled
            val consumed = scrollBy(delta)
            travelled += consumed
            onRemainingDistanceUpdated(distance - travelled)
            if (abs(delta - consumed) > 0.5f) cancelAnimation()
        }
        onRemainingDistanceUpdated(0f)
        return 0f
    }
}

private const val PAGER_SETTLE_RESPONSE = 0.32f
private const val PAGER_SETTLE_DAMPING = 1f
