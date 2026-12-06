package me.meeshy.ui.component.avatar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.avatar.AvatarCircleBadge
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.R
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyBorder
import me.meeshy.ui.theme.MeeshyPalette

/** Étiquette de test de la pastille de cercle : absente de l'arbre hors cercle. */
const val CircleLevelBadgeTestTag: String = "avatar-circle-badge"

/**
 * LA PASTILLE DE CERCLE d'un avatar (#20178, vue Amis v2 A1) — iso `AvatarCircleBadgeView` iOS : un rond de la couleur
 * de marque, cerné de [ringColor] (le fond qui la porte), l'icône du cercle en blanc. Rien hors cercle (Public, rien de
 * servi) ni sous un avatar de 28. L'appelant la pose en bas à GAUCHE, en miroir du point de présence
 * ([AvatarCircleBadge.centerOffset]). Décorative : la phrase de la ligne dit le cercle ([circleSpoken]).
 */
@Composable
fun CircleLevelBadge(level: RelationLevel?, avatarSize: Dp, ringColor: Color, modifier: Modifier = Modifier) {
    val shown = AvatarCircleBadge.shownLevel(level) ?: return
    if (!AvatarCircleBadge.isDrawn(avatarSize.value)) return
    val diameter = AvatarCircleBadge.diameter(avatarSize.value).dp
    Box(
        modifier = modifier
            .size(diameter)
            .clearAndSetSemantics { }
            .testTag(CircleLevelBadgeTestTag)
            .background(MeeshyPalette.Indigo500, CircleShape)
            .border(MeeshyBorder.emphasis, ringColor, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = circleGlyph(shown),
            contentDescription = null,
            tint = MeeshyPalette.White,
            modifier = Modifier.size(diameter * GLYPH_RATIO),
        )
    }
}

/** Ce que TalkBack ajoute au nom : « cercle Proche » (`avatar.a11y.circle`). */
@Composable
fun circleSpoken(level: RelationLevel): String = stringResource(R.string.avatar_a11y_circle, levelTitle(level, null))

/** L'icône du cercle, celle de l'audience qui le vise (`PostVisibility.icon` iOS) : goutte, flamme, deux, main, trois. */
fun circleGlyph(level: RelationLevel): ImageVector = when (level) {
    RelationLevel.BLOOD -> CircleDropVector
    RelationLevel.CLOSE -> MeeshyIcons.FlameFilled
    RelationLevel.FRIEND -> MeeshyIcons.GroupFilled
    RelationLevel.ACQUAINTANCE -> MeeshyIcons.Hand
    RelationLevel.COMMUNITY -> MeeshyIcons.GroupsFilled
    RelationLevel.PUBLIC -> MeeshyIcons.Globe
}

/** `drop.fill`, tracé ici pour rester hors du catalogue d'icônes miroir d'iOS (patron de `BatteryPillVector`). */
private val CircleDropVector: ImageVector by lazy {
    ImageVector.Builder(
        name = "CircleDrop",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(fill = SolidColor(Color.Black)) {
            moveTo(12f, 2.5f)
            curveTo(12f, 2.5f, 5f, 10.2f, 5f, 14.5f)
            arcToRelative(7f, 7f, 0f, false, false, 14f, 0f)
            curveTo(19f, 10.2f, 12f, 2.5f, 12f, 2.5f)
            close()
        }
    }.build()
}

/** La part de la pastille que l'icône occupe (iOS : 0,52 ; un peu plus ici, la grille Material porte une marge). */
private const val GLYPH_RATIO = 0.62f
