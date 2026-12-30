package me.meeshy.ui.profile

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.avatar.AvatarPresenceDot
import me.meeshy.ui.appearance.AvatarRingLayer
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.component.AvatarPresenceDotGlyph
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.MeeshyMoodBadge
import me.meeshy.ui.component.avatar.AvatarBadgeLayer
import me.meeshy.ui.component.avatar.avatarDecoratedSpill
import me.meeshy.ui.component.avatar.avatarPaintedRadius
import me.meeshy.ui.component.avatar.avatarBadge
import me.meeshy.ui.component.StoryRingState
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

public val ProfileAvatarSize: Dp = 80.dp
private val RingExtra = 8.dp

/**
 * L'avatar photo d'un profil : photo (initiales tant qu'elle manque), anneau de story réel, humeur, pastille de
 * présence et emplacement de [decor] et [ring] (le contour équipé, masqué si un blocage cache le décor). Toucher la photo appelle [onOpenImage] seulement s'il y a une image ;
 * l'anneau appelle [onViewStory], l'humeur [onMoodTap]. L'entrée en ressort respecte « Réduire les animations ».
 *
 * Le point de présence et l'humeur qui le remplace se posent dans la couche de badges ([AvatarBadgeLayer]), en bas côté
 * fin, aux tailles que la loi des ornements donne à l'EMPREINTE [size] : sur son cercle, ou hors du contour qu'elle porte
 * (#20532). L'hôte laisse sous l'avatar la place de [profileAvatarRoomBelow].
 */
@Composable
public fun ProfileAvatar(
    name: String,
    avatarUrl: String?,
    accent: Color,
    modifier: Modifier = Modifier,
    size: Dp = ProfileAvatarSize,
    storyRing: StoryRingState = StoryRingState.None,
    moodEmoji: String? = null,
    presence: PresenceState? = null,
    isBlockedByMe: Boolean = false,
    isBlockedByTarget: Boolean = false,
    decor: (@Composable BoxScope.() -> Unit)? = null,
    ring: AvatarRingDesign? = null,
    onOpenImage: (ProfileFullscreenImage) -> Unit = {},
    onViewStory: () -> Unit = {},
    onMoodTap: () -> Unit = {},
) {
    val context = LocalContext.current
    val signs = ProfileAvatarSigns.of(storyRing, moodEmoji, presence, isBlockedByMe, isBlockedByTarget, accent)
    val photoTarget = ProfileFullscreenImage.opening(avatarUrl, name)
    val reduceMotion = LocalReduceMotion.current
    val entrance = remember { Animatable(if (reduceMotion) 1f else 0.85f) }
    LaunchedEffect(Unit) { if (!reduceMotion) entrance.animateTo(1f, MeeshyMotion.springBouncy()) }

    val hint = ProfileImageCopy.openFullscreenHint(context)
    val photoTap = if (photoTarget != null) {
        Modifier.clickable(onClickLabel = ProfileImageCopy.openFullscreenActionLabel(context), role = Role.Button) {
            onOpenImage(photoTarget)
        }.semantics { contentDescription = "$name. $hint" }
    } else {
        Modifier
    }
    val outer = size + RingExtra
    val shownRing = if (signs.showsDecor) ring else null

    Box(
        modifier.size(outer).graphicsLayer {
            scaleX = entrance.value
            scaleY = entrance.value
        },
        contentAlignment = Alignment.Center,
    ) {
        if (signs.isRingTappable) {
            val ringColor = if (signs.storyRing == StoryRingState.Unread) MeeshyPalette.Indigo500 else signs.accent.copy(alpha = MeeshyOpacity.medium)
            Box(
                Modifier.size(outer).clip(CircleShape)
                    .border(if (signs.storyRing == StoryRingState.Unread) 3.dp else 1.5.dp, ringColor, CircleShape)
                    .clickable(role = Role.Button, onClick = onViewStory),
            )
        }
        AvatarRingLayer(shownRing, footprint = size, modifier = Modifier.size(size)) {
            Box(Modifier.size(size).clip(CircleShape).then(photoTap).grayscale(signs.isGrayedOut)) {
                MeeshyAvatar(name = name, size = size, containerColor = signs.accent, imageUrl = photoTarget?.url)
            }
        }
        if (signs.showsDecor && decor != null) Box(Modifier.size(outer).decorative()) { decor() }
        AvatarBadgeLayer(footprint = size, outerRadius = avatarPaintedRadius(shownRing, size)) {
            val mood = signs.moodEmoji
            val dot = AvatarPresenceDot.resolve(presence, isHere = false).takeIf { signs.presenceDot != null }
            if (mood != null) {
                MeeshyMoodBadge(
                    emoji = mood,
                    diameter = layout.mood.width.dp,
                    animates = false,
                    onTap = onMoodTap,
                    modifier = Modifier.avatarBadge(layout.mood),
                )
            } else if (dot != null) {
                Box(Modifier.avatarBadge(layout.presence()).decorative()) {
                    AvatarPresenceDotGlyph(dot = dot, layout = layout, pulses = false, wave = null, arrives = false, reduceMotion = true)
                }
            }
        }
    }
}

/**
 * L'écart à laisser sous [ProfileAvatar] avant le texte qui le suit : [gap], ou de quoi dégager l'humeur et le point,
 * que le contour [ring] pousse hors de l'avatar (iso `titleGap(avatarSpill:)` iOS). Sans contour, c'est [gap].
 */
public fun profileAvatarRoomBelow(ring: AvatarRingDesign?, size: Dp, gap: Dp): Dp {
    if (ring == null) return gap
    return maxOf(gap, avatarDecoratedSpill(ring, size) - RingExtra / 2 + MeeshySpacing.xs)
}

/** Désature tout ce que le cercle dessine (photo OU initiales) : un profil bloqué n'a plus de couleur. */
private fun Modifier.grayscale(enabled: Boolean): Modifier {
    if (!enabled) return this
    val paint = Paint().apply { colorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) }) }
    return drawWithContent {
        drawIntoCanvas { canvas ->
            canvas.saveLayer(androidx.compose.ui.geometry.Rect(0f, 0f, size.width, size.height), paint)
            drawContent()
            canvas.restore()
        }
    }
}
