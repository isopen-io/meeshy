package me.meeshy.ui.component.avatar

import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.unit.Dp

/**
 * LA DÉCOUPE D'UN AVATAR (#25388) : un aplat de [color] qui déborde de l'empreinte de [width] de chaque côté, peint
 * DERRIÈRE l'avatar. Un `border` passé à l'avatar se peint APRÈS son contenu, donc par-dessus le point de présence,
 * l'humeur, la pastille de cercle et la batterie ; la découpe se peint avant, et les badges restent au-dessus. À poser
 * en DERNIER sur le `modifier` de l'avatar, pour qu'elle épouse son empreinte. Jumelle iOS : `View.avatarCutout`.
 */
public fun Modifier.avatarCutout(width: Dp, color: Color, shape: Shape = CircleShape): Modifier = drawBehind {
    val bleed = width.toPx()
    val outline = shape.createOutline(Size(size.width + bleed * 2, size.height + bleed * 2), layoutDirection, this)
    translate(left = -bleed, top = -bleed) { drawOutline(outline, color) }
}

/**
 * Le contour d'un hôte PLUS LARGE que l'avatar qu'il enveloppe, à la géométrie d'un `border` (un trait de [width] le
 * long du bord intérieur), mais peint DERRIÈRE son contenu : les badges de l'avatar restent au-dessus de lui.
 */
public fun Modifier.avatarRimBehind(width: Dp, color: Color, shape: Shape = CircleShape): Modifier = drawBehind {
    val stroke = width.toPx()
    val outline = shape.createOutline(Size(size.width - stroke, size.height - stroke), layoutDirection, this)
    translate(left = stroke / 2, top = stroke / 2) { drawOutline(outline, color, style = Stroke(stroke)) }
}
