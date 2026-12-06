package me.meeshy.ui.component.avatar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.model.avatar.AvatarCircleBadge
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.relation.AvatarCircleStore
import me.meeshy.ui.R
import me.meeshy.ui.component.circles.titleRes
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyBorder
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/**
 * L'annuaire des cercles de la session, fourni à la racine de l'app (`MainActivity`). Absent (aperçus, tests) :
 * [rememberAvatarCircle] rend `null`, donc aucune pastille — rien n'est fabriqué.
 */
public val LocalAvatarCircleStore = staticCompositionLocalOf<AvatarCircleStore?> { null }

/** Repère de test de la pastille de cercle d'un avatar. */
public const val AvatarCircleBadgeTestTag: String = "avatar-circle-badge"

/**
 * Le cercle de [userId], lu AU PLUS BAS niveau : seul l'avatar qui l'appelle se recompose quand il change. Cache
 * d'abord : la table tenue s'affiche à la première image. `null` hors cercle, sans annuaire ou sans identifiant.
 */
@Composable
public fun rememberAvatarCircle(userId: String?): RelationLevel? {
    val store = LocalAvatarCircleStore.current ?: return null
    if (userId.isNullOrBlank()) return null
    val flow = remember(store, userId) { store.levelOf(userId) }
    val initial = remember(store, userId) { store.levels.value.level(userId) }
    val level by flow.collectAsStateWithLifecycle(initialValue = initial)
    return level
}

/** Ce que TalkBack ajoute au nom : « cercle Proche » (iOS `AvatarCircleBadge.spoken`). */
@Composable
public fun avatarCircleSpoken(level: RelationLevel): String =
    stringResource(R.string.avatar_a11y_circle, stringResource(level.titleRes()))

/**
 * L'icône d'un cercle, la même que celle de l'audience qui le vise (iOS `PostVisibility.icon`, Android
 * `StoryVisibility.icon`) : globe, groupe, main, duo, flamme, goutte.
 */
public fun RelationLevel.circleBadgeIcon(): ImageVector = when (this) {
    RelationLevel.PUBLIC -> MeeshyIcons.Public
    RelationLevel.COMMUNITY -> MeeshyIcons.GroupsFilled
    RelationLevel.ACQUAINTANCE -> MeeshyIcons.Hand
    RelationLevel.FRIEND -> MeeshyIcons.GroupFilled
    RelationLevel.CLOSE -> MeeshyIcons.FlameFilled
    RelationLevel.BLOOD -> CircleBloodDropVector
}

/**
 * La pastille posée EN BAS À GAUCHE de l'avatar, sur son contour à 45° — le miroir du point de présence : un rond de la
 * couleur de marque, cerné du fond, l'icône du cercle en blanc. Décorative pour TalkBack : l'avatar dit le cercle dans
 * son libellé. À poser dans le cadre de l'avatar, alignée `BottomStart`.
 */
@Composable
internal fun AvatarCircleBadgeGlyph(level: RelationLevel, avatarSize: Float, frameSize: Float, modifier: Modifier = Modifier) {
    val diameter = AvatarCircleBadge.diameter(avatarSize)
    val (dx, dy) = AvatarCircleBadge.centerOffset(avatarSize, frameSize, diameter)
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .offset(dx.dp, dy.dp)
            .size(diameter.dp)
            .background(MeeshyPalette.Indigo500, CircleShape)
            .border(MeeshyBorder.strong, MeeshyTheme.tokens.backgroundPrimary, CircleShape)
            .testTag(AvatarCircleBadgeTestTag)
            .clearAndSetSemantics {},
    ) {
        Icon(
            imageVector = level.circleBadgeIcon(),
            contentDescription = null,
            tint = Color.White,
            modifier = Modifier.size((diameter * ICON_RATIO).dp),
        )
    }
}

/** La goutte du Sang, tracée ici : le catalogue d'icônes miroir d'iOS n'a pas de `drop.fill` littéral. */
internal val CircleBloodDropVector: ImageVector by lazy {
    ImageVector.Builder(
        name = "CircleBloodDrop",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(fill = SolidColor(Color.Black)) {
            moveTo(12f, 2.5f)
            curveTo(12f, 2.5f, 5f, 10.2f, 5f, 14.5f)
            curveTo(5f, 18.37f, 8.13f, 21.5f, 12f, 21.5f)
            curveTo(15.87f, 21.5f, 19f, 18.37f, 19f, 14.5f)
            curveTo(19f, 10.2f, 12f, 2.5f, 12f, 2.5f)
            close()
        }
    }.build()
}

private const val ICON_RATIO = 0.52f
