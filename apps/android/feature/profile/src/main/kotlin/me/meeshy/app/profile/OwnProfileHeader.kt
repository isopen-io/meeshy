package me.meeshy.app.profile

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.ImageUploadTarget
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.banner.EntityBannerSurface
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.banner.entityBanner
import me.meeshy.ui.component.banner.entityBannerBite
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.profile.LocalProfileGameSlot
import me.meeshy.ui.profile.ProfileGamePieces
import me.meeshy.ui.profile.ProfileFullscreenImage
import me.meeshy.ui.profile.profileAvatarRoomBelow
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.ui.profile.ProfileAvatar as SocialProfileAvatar
import androidx.compose.material3.ripple

/** Le voile sombre à 40 % posé sur l'image pendant son envoi (iOS `Color.black.opacity(0.4)`). */
private val UploadVeil = MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = 0.4f)

/** Les mesures de l'en-tête de MA page (iOS `bannerAndAvatarSection`). */
internal object OwnProfileHeaderMetrics {
    val AvatarSize: Dp = 90.dp
    val AvatarRing: Dp = 4.dp
}

/**
 * L'en-tête de MA page : bannière à la hauteur que la loi donne à une fiche (`card`, coins lg) avec l'emplacement
 * niveau / rang, avatar 90 dp qui y mord de la morsure de la loi avec un anneau de fond de 4 dp, mon humeur, puis nom
 * et @pseudo. En édition, la bannière porte la capsule « Modifier » et l'avatar son crayon ; l'humeur et le nom
 * s'effacent, comme sur iOS.
 * [banner] peint le fond (photo, design équipé, cadre) — un emplacement, pour que l'en-tête reste testable.
 */
@Composable
internal fun OwnProfileHeader(
    user: MeeshyUser,
    isEditing: Boolean,
    moodEmoji: String?,
    uploading: ImageUploadTarget?,
    onPickBanner: () -> Unit,
    onPickAvatar: () -> Unit,
    onOpenImage: (ProfileFullscreenImage) -> Unit,
    onMoodTap: (() -> Unit)?,
    banner: @Composable BoxScope.() -> Unit,
    ring: AvatarRingDesign? = null,
) {
    val name = user.effectiveDisplayName
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        OwnProfileBannerFrame(
            user = user,
            name = name,
            isEditing = isEditing,
            isUploading = uploading == ImageUploadTarget.BANNER,
            canPick = uploading == null,
            onPickBanner = onPickBanner,
            onOpenImage = onOpenImage,
            banner = banner,
        )
        Box(Modifier.entityBannerBite(OwnProfileHeaderMetrics.AvatarSize), contentAlignment = Alignment.Center) {
            Box(
                Modifier
                    .size(OwnProfileHeaderMetrics.AvatarSize + OwnProfileHeaderMetrics.AvatarRing * 2)
                    .clip(CircleShape)
                    .background(MeeshyTheme.tokens.backgroundPrimary),
            )
            if (isEditing) {
                OwnProfileEditableAvatar(
                    user = user,
                    isUploading = uploading == ImageUploadTarget.AVATAR,
                    canPick = uploading == null,
                    onPick = onPickAvatar,
                )
            } else {
                SocialProfileAvatar(
                    name = name,
                    avatarUrl = user.avatar,
                    accent = MeeshyPalette.Indigo500,
                    size = OwnProfileHeaderMetrics.AvatarSize,
                    ring = ring,
                    moodEmoji = OwnProfileMood.shown(moodEmoji, isEditing = false),
                    onOpenImage = onOpenImage,
                    onMoodTap = onMoodTap ?: {},
                )
            }
        }
        if (!isEditing) {
            Column(
                modifier = Modifier.padding(top = profileAvatarRoomBelow(ring, OwnProfileHeaderMetrics.AvatarSize, gap = MeeshySpacing.sm)),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            ) {
                Text(
                    text = name,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = MeeshyTheme.tokens.textPrimary,
                )
                user.username.takeIf { it.isNotBlank() }?.let { username ->
                    Text(
                        text = "@$username",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Medium,
                        color = MeeshyPalette.Indigo500,
                    )
                }
            }
        }
    }
}

@Composable
private fun OwnProfileBannerFrame(
    user: MeeshyUser,
    name: String,
    isEditing: Boolean,
    isUploading: Boolean,
    canPick: Boolean,
    onPickBanner: () -> Unit,
    onOpenImage: (ProfileFullscreenImage) -> Unit,
    banner: @Composable BoxScope.() -> Unit,
) {
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    val photo = if (isEditing) null else ProfileFullscreenImage.opening(user.banner, name)
    val tap = photo?.let { Modifier.clickable(role = Role.Button) { onOpenImage(it) } } ?: Modifier
    Box(
        Modifier
            .fillMaxWidth()
            .entityBanner(EntityBannerSurface.CARD)
            .clip(shape)
            .background(MeeshyTheme.tokens.backgroundTertiary)
            .then(tap),
    ) {
        banner()
        if (!isEditing) OwnProfileGameBadges(userId = user.id, displayName = name)
        if (isEditing) {
            Row(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(MeeshySpacing.sm)
                    .clip(RoundedCornerShape(MeeshyRadius.pill))
                    .background(MeeshyMediaChromeColors.Scrim)
                    .clickable(enabled = canPick, role = Role.Button, onClick = onPickBanner)
                    .padding(horizontal = MeeshySpacing.smPlus, vertical = MeeshySpacing.xsPlus),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            ) {
                Icon(
                    imageVector = MeeshyIcons.PhotoFilled,
                    contentDescription = stringResource(R.string.profile_change_banner),
                    tint = MeeshyMediaChromeColors.OnMedia,
                    modifier = Modifier.size(14.dp),
                )
                Text(
                    text = stringResource(R.string.profile_edit),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyMediaChromeColors.OnMedia,
                )
            }
        }
        if (isUploading) {
            Box(
                Modifier.matchParentSize().background(UploadVeil),
                contentAlignment = Alignment.Center,
            ) {
                MeeshyProgressRing(progress = null, label = stringResource(me.meeshy.ui.R.string.media_sending), diameter = 28.dp, tone = MeeshyGlassTone.Plain)
            }
        }
    }
}

/** Le rang (coin bas, début) et le niveau (coin bas, fin), fournis par l'app ; le doigt les traverse. */
@Composable
private fun BoxScope.OwnProfileGameBadges(userId: String, displayName: String) {
    val slot = LocalProfileGameSlot.current ?: return
    if (userId.isBlank()) return
    Box(Modifier.matchParentSize().padding(horizontal = MeeshySpacing.md)) {
        ProfileGamePieces(slot, userId, displayName)
    }
}

/** L'avatar en édition : toucher choisit une photo, le crayon le signale, un voile pendant le téléversement. */
@Composable
private fun OwnProfileEditableAvatar(
    user: MeeshyUser,
    isUploading: Boolean,
    canPick: Boolean,
    onPick: () -> Unit,
) {
    val size = OwnProfileHeaderMetrics.AvatarSize
    Box(Modifier.size(size)) {
        MeeshyAvatar(
            name = user.effectiveDisplayName,
            size = size,
            imageUrl = user.avatar,
            modifier = Modifier.clickable(
                interactionSource = null,
                indication = ripple(bounded = false, radius = size / 2),
                enabled = canPick,
                role = Role.Button,
                onClick = onPick,
            ),
        )
        if (isUploading) {
            Box(
                Modifier.matchParentSize().clip(CircleShape).background(UploadVeil),
                contentAlignment = Alignment.Center,
            ) {
                MeeshyProgressRing(progress = null, label = stringResource(me.meeshy.ui.R.string.media_sending), diameter = 24.dp, tone = MeeshyGlassTone.Plain)
            }
        } else {
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .offset(x = MeeshySpacing.xs, y = MeeshySpacing.xs)
                    .size(30.dp)
                    .clip(CircleShape)
                    .background(MeeshyPalette.Indigo500)
                    .clickable(enabled = canPick, role = Role.Button, onClick = onPick),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = MeeshyIcons.EditFilled,
                    contentDescription = stringResource(R.string.profile_avatar_edit),
                    tint = MeeshyPalette.White,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}
