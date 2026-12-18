package me.meeshy.app.chat

import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.feature.chat.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.MeeshyAnimatedVisibility
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Au-dessus du compositeur : la clé de sécurité du contact a changé (#18982), jusqu'à « Compris ». */
@Composable
internal fun PeerSecurityKeyBannerHost(controller: PeerSecurityKeyController?, accentColor: Color) {
    val banner by (controller?.banner ?: NO_BANNER).collectAsStateWithLifecycle()
    MeeshyAnimatedVisibility(
        value = banner,
        enter = expandVertically() + fadeIn(),
        exit = shrinkVertically() + fadeOut(),
        label = "e2ee-peer-security-key-banner",
    ) { shown -> PeerSecurityKeyBannerRow(shown, accentColor, onRead = { controller?.markRead(shown) }) }
}

@Composable
private fun PeerSecurityKeyBannerRow(banner: PeerSecurityKeyBanner, accentColor: Color, onRead: () -> Unit) {
    val title = if (banner.peerFirstName.isEmpty()) stringResource(R.string.chat_security_key_changed_anonymous)
    else stringResource(R.string.chat_security_key_changed, banner.peerFirstName)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(MeeshyTheme.tokens.backgroundSecondary)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs)
            .testTag("conversation.e2ee.securityKeyChanged"),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(MeeshyIcons.Warning, contentDescription = null, tint = MeeshyPalette.Warning, modifier = Modifier.size(16.dp))
        Column(modifier = Modifier.weight(1f).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            Text(title, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
            Text(
                text = stringResource(R.string.chat_security_key_changed_detail),
                style = MaterialTheme.typography.bodySmall,
                color = MeeshyTheme.tokens.textSecondary,
            )
        }
        TextButton(onClick = onRead, modifier = Modifier.heightIn(min = 48.dp).testTag("conversation.e2ee.securityKeyChanged.read")) {
            Text(
                text = stringResource(R.string.chat_security_key_changed_read),
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.SemiBold,
                color = accentColor,
            )
        }
    }
}

private val NO_BANNER: StateFlow<PeerSecurityKeyBanner?> = MutableStateFlow(null)
