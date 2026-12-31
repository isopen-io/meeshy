package me.meeshy.ui.component.avatar

import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset

/** Ce que les badges et l'orbite d'un avatar peuvent déborder de lui, à toutes les tailles de la loi des ornements. */
private val FadeRoom = 24.dp

/**
 * ESTOMPE UN AVATAR AVEC SES BADGES (#20532). `Modifier.alpha` peint son contenu dans un calque aux bornes exactes de
 * l'avatar : les badges, qui en débordent, y sont rognés. Ici le calque s'agrandit tout autour ; la place que l'avatar
 * prend chez son hôte ne change pas. Opaque, rien n'est posé.
 */
public fun Modifier.avatarFade(alpha: Float): Modifier {
    if (alpha >= 1f) return this
    return layout { measurable, constraints ->
        val room = FadeRoom.roundToPx()
        val placeable = measurable.measure(constraints.offset(horizontal = room * 2, vertical = room * 2))
        layout(constraints.constrainWidth(placeable.width - room * 2), constraints.constrainHeight(placeable.height - room * 2)) {
            placeable.place(-room, -room)
        }
    }.alpha(alpha).padding(FadeRoom)
}
