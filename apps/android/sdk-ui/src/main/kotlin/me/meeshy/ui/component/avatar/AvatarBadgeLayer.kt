package me.meeshy.ui.component.avatar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.avatar.AvatarBadgeFrame
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.ui.appearance.AvatarRingLayout

/**
 * La portée de la couche de badges d'un avatar : un badge y lit [layout] — la loi des ornements projetée sur
 * l'EMPREINTE — et jamais une taille que son hôte lui passerait.
 */
@Immutable
public class AvatarBadgeScope internal constructor(
    public val layout: AvatarBadgeLayout,
    private val box: BoxScope,
) {
    /** Ancre un contenu au coin bas-FIN de l'empreinte (le coin du point et de l'humeur). */
    internal fun Modifier.atBottomEnd(): Modifier = with(box) { this@atBottomEnd.align(Alignment.BottomEnd) }
}

/**
 * LA COUCHE DE BADGES D'UN AVATAR (#22623) : un carré de la taille de l'EMPREINTE [footprint] — la taille que l'hôte
 * demande —, jamais réduit avec le visage ni glissé sous un film. Tout ce qu'un avatar porte s'y pose par
 * [avatarBadge], aux tailles et aux ancres de la loi : mêmes tailles avec ou sans story, contour, cadre fixe ou animé.
 *
 * À poser centrée sur l'avatar. [outerRadius] est le rayon de ce que peint sa décoration ([avatarPaintedRadius]) : les
 * badges et l'orbite d'écoute se posent hors d'elle, jamais dessus (décision porteur, #20532) ; `null` sans décoration.
 * L'hôte donne le contour, jamais un décalage. Les badges débordent alors l'empreinte de [avatarDecoratedSpill] : aucun
 * parent ne les rogne.
 */
@Composable
public fun AvatarBadgeLayer(
    footprint: Dp,
    modifier: Modifier = Modifier,
    outerRadius: Dp? = null,
    content: @Composable AvatarBadgeScope.() -> Unit,
) {
    val layout = remember(footprint, outerRadius) { AvatarBadgeLayout(footprint.value, outerRadius?.value) }
    Box(modifier = modifier.requiredSize(footprint)) {
        val scope = remember(layout, this) { AvatarBadgeScope(layout, this) }
        scope.content()
    }
}

/**
 * Pose un badge dans la couche, au rectangle que la loi lui donne : l'origine est le coin haut côté DÉBUT de
 * l'empreinte, et Compose mire le décalage en RTL — une seule fois, ici, jamais dans le badge.
 */
public fun Modifier.avatarBadge(frame: AvatarBadgeFrame): Modifier =
    offset(x = frame.x.dp, y = frame.y.dp).requiredSize(width = frame.width.dp, height = frame.height.dp)

/**
 * Pose la zone tactile d'un badge, plus GRANDE que l'empreinte s'il le faut : [avatarBadge] la recentrerait dans les
 * bornes de la couche. Sans taille propre, elle ne déplace rien ; Compose la mire en RTL comme le badge.
 */
internal fun Modifier.avatarTouchZone(frame: AvatarBadgeFrame): Modifier = layout { measurable, _ ->
    val zone = measurable.measure(Constraints.fixed(frame.width.dp.roundToPx(), frame.height.dp.roundToPx()))
    layout(0, 0) { zone.placeRelative(frame.x.dp.roundToPx(), frame.y.dp.roundToPx()) }
}

/**
 * Le décalage d'un badge ancré au coin bas-FIN de l'empreinte [nominal] (le point, l'humeur) : ce que son rectangle
 * dépasse de ce coin, mirée par Compose en RTL.
 */
internal fun Modifier.avatarCornerBadge(frame: AvatarBadgeFrame, nominal: Float): Modifier =
    offset(x = (frame.x + frame.width - nominal).dp, y = (frame.y + frame.height - nominal).dp)
        .requiredSize(width = frame.width.dp, height = frame.height.dp)

/**
 * Le rayon de ce que le contour [design] peint autour d'une empreinte de [footprint] : les badges et l'orbite d'écoute
 * passent au-delà. `null` sans contour.
 */
internal fun avatarPaintedRadius(design: AvatarRingDesign?, footprint: Dp, storyRingSize: Dp? = null): Dp? =
    design?.let {
        val side = footprint.value.toDouble()
        (AvatarRingLayout.make(it, side, storyRingSize?.value?.toDouble()).paintedSide(side) / 2).toFloat().dp
    }

/**
 * Ce que les badges du bas d'un avatar qui porte [design] peignent au-delà de son empreinte, liseré compris : la marge
 * qu'un hôte serré lui laisse, sans découpe, ni texte, ni voisin (#20532). Nulle sans contour : rien ne bouge.
 */
public fun avatarDecoratedSpill(design: AvatarRingDesign?, footprint: Dp): Dp =
    (avatarPaintedRadius(design, footprint)?.let { AvatarBadgeLayout(footprint.value, it.value).spill } ?: 0f).dp
