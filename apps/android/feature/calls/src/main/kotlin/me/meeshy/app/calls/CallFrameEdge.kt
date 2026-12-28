package me.meeshy.app.calls

import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** L'ombre de bordure d'un petit cadre d'appel (iOS `CallFrameEdge`, #24304). */
internal val CALL_FRAME_SHADOW = 8.dp

/**
 * **Les petits cadres d'un appel n'ont aucun contour** (iOS `CallFrameEdgeShadow`, #24304) : « Vous », les tuiles de
 * groupe, la vignette réduite et son incrustation, l'aperçu de la bannière se détachent du fond par la MÊME ombre.
 * Elle ne découpe rien : l'hôte pose son propre `clip` après elle.
 */
internal fun Modifier.callFrameEdgeShadow(shape: Shape, elevation: Dp = CALL_FRAME_SHADOW): Modifier =
    shadow(elevation = elevation, shape = shape, clip = false)
