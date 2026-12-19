package me.meeshy.app.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.composer.ComposerBottomClearance
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMotion

/**
 * L'enveloppe de la barre : transparente (aucun fond propre), avec le dégagement bas calculé selon
 * le clavier, les barres système et le multi-fenêtre ([ComposerBottomClearance] : max, jamais une
 * somme), et le repli/dépli animé (échelle 0,6 + fondu, ressort 0,32/0,82 ; fondu seul en mouvement
 * réduit). Aucun glissé ne part de la barre elle-même (décision 15) : seuls (+), Envoyer et le sticker
 * tirent la réduction (D1), et la barre suit leur doigt par [reduceOffsetDp], lu au dessin seulement.
 */
@Composable
internal fun ComposerShellLayout(
    minimized: Boolean,
    reduceOffsetDp: () -> Float,
    minimizedContent: @Composable () -> Unit,
    expandedContent: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val reduceMotion = LocalReduceMotion.current
    val imeShown = WindowInsets.ime.getBottom(density) > 0
    val safeBottomDp = with(density) { WindowInsets.navigationBars.getBottom(this).toDp().value }
    val clearance = if (imeShown) 0f else ComposerBottomClearance.required(safeBottomDp)
    val move = spring<Float>(dampingRatio = 0.82f, stiffness = MeeshyMotion.stiffnessForResponse(0.32f))
    val enter = if (reduceMotion) fadeIn() else scaleIn(initialScale = 0.6f, animationSpec = move) + fadeIn()
    val exit = if (reduceMotion) fadeOut() else scaleOut(targetScale = 0.6f, animationSpec = move) + fadeOut()
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .imePadding()
            .padding(bottom = clearance.dp),
        contentAlignment = Alignment.BottomEnd,
    ) {
        AnimatedVisibility(visible = minimized, enter = enter, exit = exit) { minimizedContent() }
        AnimatedVisibility(
            visible = !minimized,
            enter = enter,
            exit = exit,
            modifier = Modifier.graphicsLayer { translationY = reduceOffsetDp() * density.density },
        ) { expandedContent() }
    }
}
