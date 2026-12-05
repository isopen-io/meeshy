package me.meeshy.ui.component.chrome

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import me.meeshy.sdk.model.chrome.AmbientGlowProfile
import me.meeshy.sdk.model.chrome.AmbientGlowRendering
import me.meeshy.sdk.model.chrome.resolveAmbientGlowRendering

/**
 * Un halo de décor : le disque `color` de la taille de l'élément, flouté de `blurRadius` (iOS `blur(radius:)`).
 * Dès l'API 31, le flou système ; en dessous, où `Modifier.blur` ne fait rien, le même profil peint en dégradé
 * radial qui s'éteint vers le transparent — jamais un disque à bord net ([resolveAmbientGlowRendering]).
 */
public fun Modifier.ambientGlow(color: Color, blurRadius: Dp, sdkInt: Int = Build.VERSION.SDK_INT): Modifier =
    when (resolveAmbientGlowRendering(sdkInt)) {
        AmbientGlowRendering.Blurred ->
            blur(blurRadius, edgeTreatment = BlurredEdgeTreatment.Unbounded).background(color, CircleShape)
        AmbientGlowRendering.RadialFade -> drawWithCache {
            val discRadius = size.minDimension / 2f
            val blurPx = blurRadius.toPx()
            val outer = AmbientGlowProfile.outerRadius(discRadius, blurPx)
            val middle = Offset(size.width / 2f, size.height / 2f)
            val stops = AmbientGlowProfile.stops(discRadius, blurPx)
                .map { it.fraction to color.copy(alpha = color.alpha * it.alpha) }
                .toTypedArray()
            val brush = Brush.radialGradient(colorStops = stops, center = middle, radius = outer)
            onDrawBehind { drawCircle(brush = brush, radius = outer, center = middle) }
        }
    }
