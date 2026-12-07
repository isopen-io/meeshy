package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.UnifiedMapZonePlacement
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

private val PANEL_SHAPE = RoundedCornerShape(24.dp)

/**
 * LE PANNEAU D'UNE ZONE SUR GRAND ÉCRAN (#22680), iso `UnifiedMapScreen` en `.panel` (iOS, #22663) : à droite de la carte,
 * large de [UnifiedMapZonePlacement.PANEL_WIDTH], la même zone que la feuille ([MapZoneSheet]) ; la carte reste à gauche,
 * entière et touchable. Il se ferme par ✕ ou en touchant ailleurs sur la carte.
 */
@Composable
internal fun MapZonePanel(title: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(16.dp), contentAlignment = Alignment.CenterEnd) {
        Column(
            Modifier
                .width(UnifiedMapZonePlacement.PANEL_WIDTH.dp)
                .fillMaxHeight()
                .shadow(16.dp, PANEL_SHAPE)
                .clip(PANEL_SHAPE)
                .background(MeeshyTheme.tokens.backgroundPrimary)
                .semantics { paneTitle = title }
                .padding(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                IconButton(onClick = onClose) {
                    Icon(MeeshyIcons.Close, contentDescription = stringResource(R.string.map_zone_close), tint = MeeshyTheme.tokens.textSecondary)
                }
            }
            content()
        }
    }
}
