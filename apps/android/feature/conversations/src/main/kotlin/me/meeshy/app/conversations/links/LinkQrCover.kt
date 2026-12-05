package me.meeshy.app.conversations.links

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.launch
import me.meeshy.feature.conversations.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.MeeshyCodeCard
import me.meeshy.ui.component.kit.MeeshyCodeCardSize
import me.meeshy.ui.component.kit.MeeshyCodeCardStyle
import me.meeshy.ui.component.kit.MeeshyCodeCardTilt
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.presentation.MeeshyCoverDialog
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Le QR d'un lien en grand, sur une plaque claire lisible de loin — la MÊME présentation pour le lien de profil et le lien de
 * suivi : ✕ de verre en haut à droite, la carte du code et son adresse au centre, « Partager l'image » sous elle. L'image n'est
 * dessinée qu'au toucher de « Partager l'image ».
 */
@Composable
internal fun LinkQrCover(
    payload: String,
    caption: String,
    label: String,
    fileName: String,
    accent: Color,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val shareTitle = stringResource(R.string.links_face_qr_share_image)
    MeeshyCoverDialog(onDismissRequest = onDismiss) {
        Box(Modifier.fillMaxSize().background(MeeshyTheme.tokens.backgroundPrimary)) {
            Column(
                Modifier.align(Alignment.Center).padding(MeeshySpacing.lg),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
            ) {
                MeeshyCodeCard(
                    payload = payload,
                    label = label,
                    caption = caption,
                    size = MeeshyCodeCardSize.Large,
                    style = MeeshyCodeCardStyle.Plain,
                    tilt = MeeshyCodeCardTilt.None,
                )
                MeeshyButton(
                    title = shareTitle,
                    onClick = {
                        scope.launch {
                            QrLinkShare.render(payload)?.let { QrLinkShare.share(context, it, fileName, shareTitle) }
                        }
                    },
                    icon = MeeshyIcons.Share,
                    kind = MeeshyButtonKind.Accent,
                    tint = accent,
                    size = MeeshyButtonSize.S50,
                )
            }
            MeeshyGlassButton(
                icon = MeeshyIcons.Close,
                label = stringResource(R.string.links_face_close),
                onClick = { dismiss() },
                size = MeeshyGlassButtonSize.S44,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .windowInsetsPadding(WindowInsets.statusBars)
                    .padding(MeeshySpacing.md),
            )
        }
    }
}
