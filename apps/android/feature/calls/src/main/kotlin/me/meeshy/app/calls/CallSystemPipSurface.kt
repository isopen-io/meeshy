package me.meeshy.app.calls

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.hexColor

/**
 * Ce que montre la fenêtre flottante système (#24156) : la vidéo de l'autre ([video]), sinon la CARTE de la personne
 * (avatar, nom, durée) — un appel audio garde ainsi sa fenêtre en arrière-plan.
 */
@Composable
fun CallSystemPipSurface(
    state: CallUiState,
    modifier: Modifier = Modifier,
    peerAvatarUrl: String? = null,
    peerUserId: String = "",
    video: (@Composable (Modifier) -> Unit)? = null,
) {
    Column(
        modifier = modifier.fillMaxSize().background(Color.Black),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (video != null) {
            video(Modifier.fillMaxSize())
        } else {
            MeeshyAvatar(
                name = state.peerName,
                size = 56.dp,
                containerColor = hexColor(CallTileRim.peerAvatar(peerUserId, state.peerName)),
                imageUrl = peerAvatarUrl,
                modifier = Modifier.clearAndSetSemantics { },
            )
            Text(
                text = state.peerName,
                style = MaterialTheme.typography.labelLarge,
                color = Color.White,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(text = pillStatusLine(state), style = MaterialTheme.typography.labelSmall, color = Color.White)
        }
    }
}
