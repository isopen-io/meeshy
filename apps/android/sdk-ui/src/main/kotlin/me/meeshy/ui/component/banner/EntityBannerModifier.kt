package me.meeshy.ui.component.banner

import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.banner.EntityBannerLayout
import me.meeshy.sdk.model.banner.EntityBannerSurface

/**
 * LA BANNIÈRE D'UNE ENTITÉ, CÔTÉ COMPOSE (#22624) — une personne, une communauté, une conversation. L'hôte déclare sa
 * [surface] ; la hauteur vient de la loi ([EntityBannerLayout]) pour la largeur que le parent lui donne, lue dans les
 * contraintes : aucun écran ne la fixe ni ne mesure rien. Une largeur non bornée rend le plancher de la surface.
 *
 * [shown] rend la hauteur AFFICHÉE à partir de celle de la loi : l'en-tête qui se replie y branche son plan de repli,
 * sans redéclarer la hauteur dépliée. Une hauteur affichée qui n'est pas un nombre fini retombe sur celle de la loi.
 */
public fun Modifier.entityBanner(
    surface: EntityBannerSurface,
    shown: (lawHeight: Float) -> Float = { it },
): Modifier = layout { measurable, constraints ->
    val widthDp = if (constraints.hasBoundedWidth) constraints.maxWidth.toDp().value else 0f
    val lawHeight = EntityBannerLayout.height(surface, widthDp)
    val shownHeight = shown(lawHeight).takeIf { it.isFinite() } ?: lawHeight
    val height = constraints.constrainHeight(shownHeight.dp.roundToPx())
    val placeable = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
    layout(placeable.width, height) { placeable.place(0, 0) }
}

/** De combien un avatar d'empreinte [avatar] mord sur le bas de la bannière qu'il chevauche : la morsure de la loi. */
public fun entityBannerAvatarOverlap(avatar: Dp): Dp = EntityBannerLayout.avatarOverlap(avatar.value).dp

/**
 * Remonte ce bloc sur la bannière posée juste au-dessus, de la morsure d'un avatar d'empreinte [avatar], et rend la
 * place qu'il ne prend plus : ce qui suit se cale sous lui, sans vide.
 */
public fun Modifier.entityBannerBite(avatar: Dp): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val bite = entityBannerAvatarOverlap(avatar).roundToPx()
    layout(placeable.width, (placeable.height - bite).coerceAtLeast(0)) { placeable.place(0, -bite) }
}
