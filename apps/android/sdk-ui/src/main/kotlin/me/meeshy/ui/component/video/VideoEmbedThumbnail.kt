package me.meeshy.ui.component.video

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import coil.compose.AsyncImage
import me.meeshy.sdk.model.media.VideoEmbedDestination
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyGlassButtonFace
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.icons.MeeshyIcons

public const val VideoEmbedProviderBadgeTestTag: String = "video-embed-provider-badge"

/**
 * Façade d'un lien vidéo embarqué (miroir de `VideoEmbedThumbnail` + `VideoEmbedContainer`, iOS) :
 * vignette 16:9 arrondie, disque lecture de verre du kit teinté de l'accent (il s'enfonce avec la vignette), badge du fournisseur. Le tap ouvre
 * le lien suivi `/l/token` s'il existe, sinon l'URL de visionnage canonique, par `ACTION_VIEW`, avec
 * haptique légère. L'accent est passé en paramètre par l'appelant.
 */
@Composable
public fun VideoEmbedThumbnail(
    thumbnailUrl: String,
    providerLabel: String,
    watchUrl: String,
    accent: Color,
    modifier: Modifier = Modifier,
    trackedUrl: String? = null,
    onOpen: ((String) -> Unit)? = null,
) {
    val context = LocalContext.current
    val haptics = rememberMeeshyHaptics()
    val label = stringResource(R.string.video_embed_play, providerLabel)
    val destination = VideoEmbedDestination.url(watchUrl, trackedUrl)
    val shape = RoundedCornerShape(MeeshyRadius.smPlus)
    val source = remember { MutableInteractionSource() }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .clip(shape)
            .background(MeeshyMediaChromeColors.ScrimSoft)
            .clickable(interactionSource = source, indication = LocalIndication.current, role = Role.Button, onClickLabel = label) {
                haptics.light()
                if (onOpen != null) onOpen(destination) else runCatching {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(destination)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            }
            .semantics { contentDescription = label; role = Role.Button },
        contentAlignment = Alignment.Center,
    ) {
        AsyncImage(
            model = thumbnailUrl,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        Box(Modifier.fillMaxSize().background(MeeshyMediaChromeColors.ScrimSoft))
        MeeshyGlassButtonFace(
            icon = MeeshyIcons.Play,
            size = MeeshyGlassButtonSize.S44,
            tone = MeeshyGlassTone.Deep,
            tint = accent,
            interactionSource = source,
            modifier = Modifier.clearAndSetSemantics { },
        )
        Text(
            text = providerLabel,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyMediaChromeColors.OnMedia,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(MeeshySpacing.sm)
                .clip(RoundedCornerShape(MeeshyRadius.xl))
                .background(MeeshyMediaChromeColors.Scrim)
                .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.xs)
                .testTag(VideoEmbedProviderBadgeTestTag),
        )
    }
}
