package me.meeshy.ui.component.avatar

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.keyframes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.relation.AvatarCircleStore
import me.meeshy.ui.R
import me.meeshy.ui.appearance.FrameMotionRun
import me.meeshy.ui.appearance.rememberFrameMotionGate
import me.meeshy.ui.component.circles.titleRes
import me.meeshy.ui.icons.MeeshyIcons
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
 * Ce qu'un niveau peint lui-même : son glyphe, de haut en bas, de la première à la dernière de [colors] ; [plate], le
 * disque qui le porte sur un avatar ; [tint], sa couleur en aplat (un nom, une pilule, un bouton).
 */
@Immutable
public data class CircleBadgeStyle(val colors: List<Color>, val plate: Color, val tint: Color, val flickers: Boolean = false)

/**
 * **La goutte du Sang est rouge sang, la flamme du Proche va du jaune au rouge en passant par l'orange** (#20532) : la
 * SEULE source de ces deux couleurs sur Android — la pastille d'avatar, le profil, « Mes cercles » et l'audience la lisent,
 * et l'indigo de marque n'y revient pas. `null` : le niveau n'a pas de couleur à lui, son glyphe reste blanc sur la marque.
 */
public fun circleBadgeStyle(level: RelationLevel): CircleBadgeStyle? = when (level) {
    RelationLevel.BLOOD -> CircleBadgeStyle(
        colors = listOf(MeeshyPalette.ErrorStrong),
        plate = MeeshyPalette.SurfaceDarkRaised,
        tint = MeeshyPalette.ErrorStrong,
    )
    RelationLevel.CLOSE -> CircleBadgeStyle(
        colors = listOf(MeeshyPalette.Warning, MeeshyPalette.Orange500, MeeshyPalette.ErrorStrong),
        plate = MeeshyPalette.SurfaceDarkRaised,
        tint = MeeshyPalette.Orange500,
        flickers = true,
    )
    RelationLevel.FRIEND, RelationLevel.ACQUAINTANCE, RelationLevel.COMMUNITY, RelationLevel.PUBLIC -> null
}

/**
 * Le glyphe d'un cercle, dans SES couleurs. La flamme du Proche vacille un instant, puis se repose : rien ne tourne entre
 * deux vacillements, ni hors écran, ni sous [me.meeshy.ui.accessibility.LocalReduceMotion], ni en économie d'énergie
 * ([rememberFrameMotionGate]). [ink] est l'encre d'un niveau sans couleur à lui. Décoratif : l'hôte dit le cercle.
 */
@Composable
public fun CircleLevelGlyph(level: RelationLevel, size: Dp, modifier: Modifier = Modifier, ink: Color = Color.White) {
    val style = circleBadgeStyle(level)
    if (style == null) {
        Icon(level.circleBadgeIcon(), contentDescription = null, tint = ink, modifier = modifier.size(size))
        return
    }
    val sway = if (style.flickers) rememberFlicker() else null
    val fill = remember(style) { if (style.colors.size > 1) Brush.verticalGradient(style.colors) else SolidColor(style.colors.first()) }
    Icon(
        imageVector = level.circleBadgeIcon(),
        contentDescription = null,
        tint = Color.Black,
        modifier = modifier
            .size(size)
            .then(sway?.gate ?: Modifier)
            .graphicsLayer {
                compositingStrategy = CompositingStrategy.Offscreen
                transformOrigin = TransformOrigin(0.5f, 1f)
                val lean = sway?.lean?.value ?: 0f
                scaleY = 1f + FLICKER_STRETCH * lean
                rotationZ = FLICKER_DEGREES * lean
            }
            .drawWithContent {
                drawContent()
                drawRect(fill, blendMode = BlendMode.SrcIn)
            },
    )
}

private class Flicker(val lean: Animatable<Float, AnimationVector1D>, val gate: Modifier)

@Composable
private fun rememberFlicker(): Flicker {
    val gate = rememberFrameMotionGate(animates = true)
    val lean = remember { Animatable(0f) }
    LaunchedEffect(gate.run) {
        lean.snapTo(0f)
        while (gate.run == FrameMotionRun.RUNNING) {
            lean.animateTo(0f, FLICKER)
            delay(FLICKER_REST_MILLIS)
        }
    }
    return Flicker(lean, gate.modifier)
}

private const val FLICKER_STRETCH = 0.08f
private const val FLICKER_DEGREES = 5f
private const val FLICKER_REST_MILLIS = 2_400L
private val FLICKER = keyframes<Float> {
    durationMillis = 900
    0f at 0
    1f at 160
    -0.7f at 360
    0.5f at 560
    -0.3f at 740
}

/**
 * La pastille posée EN BAS CÔTÉ DÉBUT de l'avatar, sur le cercle de l'empreinte à 45° — le miroir du point de présence :
 * un rond de la couleur de marque, détaché du visage par le liseré de la loi, l'icône du cercle en blanc — sauf Sang et
 * Proche, qui portent LEUR couleur sur un disque neutre sombre ([circleBadgeStyle], #20532). Diamètre,
 * glyphe, liseré et ancre viennent de [layout] ; sous le seuil de la loi, rien ne se peint. Décorative pour TalkBack :
 * l'avatar dit le cercle dans son libellé. À poser dans la couche de badges de l'avatar ([AvatarBadgeLayer]).
 */
@Composable
internal fun AvatarCircleBadgeGlyph(level: RelationLevel, layout: AvatarBadgeLayout, modifier: Modifier = Modifier) {
    val frame = layout.circle ?: return
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .avatarBadge(frame)
            .clearAndSetSemantics { testTag = AvatarCircleBadgeTestTag }
            .background(MeeshyTheme.tokens.backgroundPrimary, CircleShape)
            .padding(layout.rim.dp)
            .background(circleBadgeStyle(level)?.plate ?: MeeshyPalette.Indigo500, CircleShape),
    ) {
        CircleLevelGlyph(level, size = layout.circleGlyph.dp)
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

