package me.meeshy.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * Les teintes fixes de la ligne d'ami (vue Amis v2, #22466) que la palette générée depuis iOS ne porte pas encore : la
 * pastille de flamme ambre (fond ambre 100, encre ambre 800, la maquette) et la capsule sombre de la batterie posée sur
 * l'avatar. Elles ne suivent pas le thème : une pastille posée se lit pareil sur fond clair ou sombre.
 */
object MeeshyFriendRowColors {
    /** Ambre 100 : le fond de la pastille de flamme. */
    val FlamePill: Color = Color(0xFFFEF3C7)

    /** Ambre 800 : l'encre de la pastille de flamme (contraste ≥ 4,5 sur ambre 100). */
    val FlamePillInk: Color = Color(0xFF92400E)

    /** La capsule de la batterie : noir à 55 %, la pile s'y dessine en blanc. */
    val BatteryCapsule: Color = Color(0x8C000000)
}
