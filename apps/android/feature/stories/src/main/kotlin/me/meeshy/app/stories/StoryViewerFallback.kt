package me.meeshy.app.stories

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import me.meeshy.feature.stories.R
import me.meeshy.sdk.model.story.StoryLoadingOverlayPolicy
import me.meeshy.ui.component.chrome.FullscreenTopBar
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

/**
 * L'attente du lecteur avant sa première story, comme iOS (`StoryViewerContainer.loadingOverlay`) : « Chargement… » et
 * la croix pour sortir, sur fond sombre. Rien ne paraît pendant la grâce ([StoryLoadingOverlayPolicy.SPINNER_GRACE_MS]) :
 * la relecture du cache répond en quelques millisecondes, et un spinner qui clignote à chaque ouverture dirait
 * « j'attends le réseau » alors que la story est déjà là.
 */
@Composable
internal fun StoryViewerLoading(onClose: () -> Unit) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(StoryLoadingOverlayPolicy.SPINNER_GRACE_MS)
        shown = true
    }
    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        if (!shown) return@Box
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
            modifier = Modifier.align(Alignment.Center),
        ) {
            CircularProgressIndicator(color = MeeshyPalette.White, strokeWidth = 2.dp, modifier = Modifier.size(28.dp))
            Text(
                text = stringResource(R.string.stories_viewer_loading),
                color = MeeshyPalette.White.copy(alpha = 0.6f),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        FullscreenTopBar(onClose = onClose, modifier = Modifier.align(Alignment.TopCenter))
    }
}

/**
 * Le repli quand l'auteur demandé n'a aucune story jouable, ni en cache ni sur le réseau :
 * « Story introuvable », Réessayer, Fermer — le miroir de `StoryViewerContainer`
 * (`story.viewer.notFound.*`). Jamais la story d'un autre auteur à la place.
 */
@Composable
internal fun StoryViewerNotFound(onRetry: () -> Unit, onClose: () -> Unit) {
    Box(
        modifier = Modifier.fillMaxSize().background(Color.Black),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            modifier = Modifier.padding(MeeshySpacing.xl),
        ) {
            Icon(
                Icons.Outlined.ErrorOutline,
                contentDescription = null,
                tint = MeeshyPalette.White.copy(alpha = 0.7f),
                modifier = Modifier.size(44.dp),
            )
            Text(
                text = stringResource(R.string.stories_viewer_not_found_title),
                color = MeeshyPalette.White,
                style = MaterialTheme.typography.titleMedium,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                Button(onClick = onRetry) { Text(stringResource(R.string.stories_viewer_retry)) }
                OutlinedButton(onClick = onClose) {
                    Text(stringResource(R.string.stories_viewer_close), color = MeeshyPalette.White)
                }
            }
        }
    }
}
