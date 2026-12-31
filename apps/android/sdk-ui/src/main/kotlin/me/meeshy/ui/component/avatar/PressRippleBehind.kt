package me.meeshy.ui.component.avatar

import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape

/**
 * L'onde d'un appui, arrondie à [shape] et peinte DERRIÈRE le contenu (#26878). Une zone touchable qui se découpe pour
 * arrondir son onde coupe aussi le liseré du point de présence et 👀, qui débordent l'avatar même sans contour.
 *
 * À poser en premier enfant d'une `Box` dont l'appui reçoit la même [press] et aucune indication.
 */
@Composable
public fun BoxScope.PressRippleBehind(press: InteractionSource, shape: Shape) {
    Box(Modifier.matchParentSize().clip(shape).indication(press, ripple()))
}
