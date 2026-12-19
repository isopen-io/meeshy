package me.meeshy.app.conversations

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.meeshy.feature.conversations.R
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.kit.MeeshyStatusCapsule
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleEdge
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Etats sans liste : initial, recherche a froid, aucun resultat (icone + titre + sous-titre fusionnes pour TalkBack). */
@Composable
internal fun SearchStatus(label: String, sublabel: String? = null, showSpinner: Boolean = false) {
    val description = listOfNotNull(label, sublabel).joinToString(". ")
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 60.dp, start = MeeshySpacing.xl, end = MeeshySpacing.xl)
            .semantics(mergeDescendants = true) {
                contentDescription = description
                if (showSpinner) liveRegion = LiveRegionMode.Polite
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        if (showSpinner) {
            CircularProgressIndicator(color = MeeshyPalette.Indigo500)
        } else {
            Icon(
                imageVector = MeeshyIcons.Search,
                contentDescription = null,
                tint = MeeshyTheme.tokens.textMuted,
                modifier = Modifier.size(44.dp),
            )
        }
        Text(
            text = label,
            style = MaterialTheme.typography.titleMedium,
            color = MeeshyTheme.tokens.textPrimary,
        )
        if (sublabel != null) {
            Text(
                text = sublabel,
                style = MaterialTheme.typography.bodyMedium,
                color = MeeshyTheme.tokens.textMuted,
            )
        }
    }
}

/** Hors ligne et rien a montrer : le bloc d'etat du kit, wifi barre, message de connexion, Reessayer (iOS `retryStateView`). */
@Composable
internal fun SearchOfflineState(onRetry: () -> Unit) {
    MeeshyStateBlock(
        kind = MeeshyStateBlockKind.Offline,
        title = stringResource(R.string.global_search_offline_title),
        primary = MeeshyStateBlockAction(title = stringResource(R.string.global_search_retry), perform = onRetry),
        glyph = MeeshyIcons.WifiOff,
        modifier = Modifier.fillMaxWidth().padding(top = 60.dp, start = MeeshySpacing.xl, end = MeeshySpacing.xl),
    )
}

/** Pastille discrete en surimpression (capsule d'etat du kit) : une revalidation tourne par-dessus la liste servie. */
@Composable
internal fun SearchRevalidationPill(modifier: Modifier = Modifier) {
    MeeshyStatusCapsule(
        message = stringResource(R.string.global_search_searching),
        kind = MeeshyStatusCapsuleKind.Info,
        edge = MeeshyStatusCapsuleEdge.Top,
        modifier = modifier.padding(top = MeeshySpacing.sm),
        leading = {
            CircularProgressIndicator(
                modifier = Modifier.size(12.dp),
                strokeWidth = 1.5.dp,
                color = MeeshyPalette.Indigo500,
            )
        },
    )
}
