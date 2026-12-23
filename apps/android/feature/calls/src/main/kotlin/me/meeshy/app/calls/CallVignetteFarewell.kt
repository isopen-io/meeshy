package me.meeshy.app.calls

import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallReducedEnding
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme

/**
 * #24395 — la vignette qui DIT la fin de l'appel avant de se résorber (iOS `CallReducedEnding`, #24389) : le motif de
 * fin ([reason], dit comme la carte du plein écran), la [duration] figée quand l'appel s'était connecté, et [leaving]
 * une fois la lecture faite — la vignette rétrécit alors vers son bord en s'effaçant.
 */
data class CallVignetteFarewell(
    val reason: CallEndReason?,
    val duration: String?,
    val leaving: Boolean,
)

/** La sortie : rétrécir vers le bord le plus proche en s'effaçant ; avec les animations réduites, un fondu seul. */
internal fun Modifier.callVignetteResorbs(leaving: Boolean, onTrailingSide: Boolean, reduceMotion: Boolean): Modifier = composed {
    val millis = CallReducedEnding.exitMillis(reduceMotion)
    val progress by animateFloatAsState(if (leaving) 1f else 0f, tween(millis), label = "callVignetteResorbs")
    val endScale = CallReducedEnding.exitScale(reduceMotion)
    graphicsLayer {
        val scale = 1f + (endScale - 1f) * progress
        scaleX = scale
        scaleY = scale
        alpha = 1f - progress
        transformOrigin = TransformOrigin(if (onTrailingSide) 1f else 0f, 0.5f)
    }
}

/** « Appel terminé » et la durée, sur le verre de la vignette : le même visage que la carte de fin (iOS `CallReducedFarewellFace`). */
@Composable
internal fun CallVignetteFarewellFace(
    title: String,
    duration: String?,
    shape: Shape,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
) {
    val appeared = remember { MutableTransitionState(false).apply { targetState = true } }
    val fade = CallReducedEnding.exitMillis(LocalReduceMotion.current)
    AnimatedVisibility(visibleState = appeared, enter = fadeIn(tween(fade)), modifier = modifier) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .clip(shape)
                .background(MeeshyTheme.tokens.backgroundSecondary.copy(alpha = FACE_ALPHA))
                .padding(if (compact) 0.dp else 4.dp)
                .clearAndSetSemantics { },
            verticalArrangement = Arrangement.spacedBy(if (compact) 0.dp else 2.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                textAlign = TextAlign.Center,
                maxLines = if (compact) 1 else 3,
                overflow = TextOverflow.Ellipsis,
            )
            duration?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.labelSmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                )
            }
        }
    }
}

private const val FACE_ALPHA = 0.92f
