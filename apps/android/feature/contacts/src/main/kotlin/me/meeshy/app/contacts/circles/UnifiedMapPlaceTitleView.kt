package me.meeshy.app.contacts.circles

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.relation.UnifiedMapChromeLaw
import me.meeshy.sdk.model.relation.UnifiedMapPlaceTitle
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMediaChromeColors

internal const val MAP_PLACE_TITLE_TAG = "map.placeTitle"

private const val TITLE_SP = 20
private const val MINIMUM_SCALE = 0.7f
private const val HALO_DP = 1
private const val SHADOW_DP = 4
private const val SHADOW_ALPHA = 0.7f

/**
 * LE TITRE DE LIEU, IMPRIMÉ SUR LA CARTE (#24074), iso `UnifiedMapPlaceTitleView` (iOS) : le nom de ce que la carte montre,
 * posé à même le fond — ni surface, ni capsule, ni verre. Un contour de 1 dp et une ombre de 4 dp de la teinte opposée le
 * gardent lisible sur le plan comme sur le satellite. Il ne porte aucun geste : un toucher le traverse jusqu'à la carte.
 * TalkBack le lit comme l'en-tête de la carte. Changer de lieu fond un nom dans l'autre en 200 ms (sans fondu quand les
 * animations sont coupées). 20 sp, gras fort, une ligne, réduite jusqu'à 70 % avant de se couper.
 *
 * [isOverImagery] : le fond est une image (satellite), le titre s'écrit en clair. Les tuiles du plan restent claires dans
 * les deux thèmes : sur le plan, le titre s'écrit foncé quel que soit le thème.
 */
@Composable
internal fun UnifiedMapPlaceTitleView(title: UnifiedMapPlaceTitle?, isOverImagery: Boolean, modifier: Modifier = Modifier) {
    val reduceMotion = LocalReduceMotion.current
    val ink = if (isOverImagery) MeeshyMediaChromeColors.OnMedia else MeeshyMediaChromeColors.MediaBackdrop
    val halo = if (isOverImagery) MeeshyMediaChromeColors.MediaBackdrop else MeeshyMediaChromeColors.OnMedia
    Crossfade(
        targetState = title?.text,
        modifier = modifier.fillMaxWidth(),
        animationSpec = if (reduceMotion) snap() else tween(UnifiedMapChromeLaw.TITLE_FADE_MS),
        label = "mapPlaceTitle",
    ) { text ->
        if (text != null) PrintedTitle(text, ink, halo)
    }
}

@Composable
private fun PrintedTitle(text: String, ink: Color, halo: Color) {
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val base = TextStyle(fontSize = TITLE_SP.sp, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center)
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        val available = with(density) { maxWidth.toPx() }
        val scale = remember(text, available, density.fontScale) {
            val natural = measurer.measure(text, base, maxLines = 1).size.width.toFloat()
            if (natural <= 0f) 1f else (available / natural).coerceIn(MINIMUM_SCALE, 1f)
        }
        val sized = base.copy(fontSize = (TITLE_SP * scale).sp)
        val haloWidth = with(density) { (HALO_DP * 2).dp.toPx() }
        val shadow = Shadow(halo.copy(alpha = SHADOW_ALPHA), Offset.Zero, with(density) { SHADOW_DP.dp.toPx() })
        Box(contentAlignment = Alignment.Center) {
            Text(
                text = text,
                style = sized.copy(color = halo, drawStyle = Stroke(width = haloWidth, join = StrokeJoin.Round), shadow = shadow),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clearAndSetSemantics { },
            )
            Text(
                text = text,
                style = sized.copy(color = ink),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() }.testTag(MAP_PLACE_TITLE_TAG),
            )
        }
    }
}
