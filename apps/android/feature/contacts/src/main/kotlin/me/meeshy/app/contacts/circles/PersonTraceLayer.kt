package me.meeshy.app.contacts.circles

import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.UnifiedMapPersonTrace
import me.meeshy.ui.component.kit.MeeshyMapTrace
import me.meeshy.ui.component.kit.MeeshyMapTraceKind
import me.meeshy.ui.component.kit.MeeshyMapTracePoint

/**
 * LE TRAIT DE MOI À LA PERSONNE CHOISIE (#22681), iso `UnifiedMapPeoplePins.traceLayer` (iOS, #22643) : un lien du kit
 * (K54) de ma position à la sienne TELLE QUE SERVIE, sous les épingles, avec sa distance NUE posée au milieu (« 2,4 km » ;
 * sans décimale pour un partage flou — le trait part de moi, « de moi » ne s'écrit plus, #24046). Ancré au centre de la scène et grand comme elle : ses deux bouts se projettent sur la même grille que les
 * épingles. Il se tait au lecteur d'écran : la fiche dit déjà la distance.
 */
@Composable
@Suppress("LongParameterList")
internal fun PersonTraceLayer(
    trace: UnifiedMapPersonTrace,
    center: GeoPoint,
    zoom: Int,
    widthDp: Int,
    heightDp: Int,
    tint: Color,
) {
    val label = formatShortDistance(trace.distance, LocalConfiguration.current.locales[0]) ?: return
    val points = remember(trace, center, zoom, widthDp, heightDp) {
        listOf(trace.from, trace.to).map { screenPoint(it, center, zoom, widthDp, heightDp) }
    }
    MeeshyMapTrace(
        points = points,
        kind = MeeshyMapTraceKind.Link,
        modifier = Modifier.requiredSize(widthDp.dp, heightDp.dp),
        tint = tint,
        midLabel = label,
    )
}

/** Le point d'écran (dp) d'une position, dans un cadre de la taille de la scène centré sur [center]. */
private fun screenPoint(point: GeoPoint, center: GeoPoint, zoom: Int, widthDp: Int, heightDp: Int): MeeshyMapTracePoint {
    val (cx, cy) = SlippyMap.worldPixel(center, zoom)
    val (x, y) = SlippyMap.worldPixel(point, zoom)
    return MeeshyMapTracePoint((x - cx + widthDp / 2.0).toFloat(), (y - cy + heightDp / 2.0).toFloat())
}
