package me.meeshy.app.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.HourglassEmpty
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.model.ComposerClosure
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * L'avis qui REMPLACE la ligne quand le composeur est fermé, dans l'ordre de préséance : la fermeture de la conversation
 * (#15269), puis l'E2EE que l'appareil ne sait pas encore écrire (#13110), puis la lecture seule.
 */
@Composable
internal fun ComposerClosedNotice(closure: ComposerClosure?, isEndToEnd: Boolean, accentColor: androidx.compose.ui.graphics.Color) {
    val modifier = Modifier.padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.md)
    when {
        closure != null -> ComposerClosureNotice(closure = closure, accentColor = accentColor, modifier = modifier)
        isEndToEnd -> ComposerEndToEndNotice(modifier = modifier)
        else -> ComposerReadOnlyNotice(modifier = modifier)
    }
}

/**
 * Read-only composer state for a participant whose permissions deny sending text
 * (a share-link guest with `canSendMessages = false`). The thin, coverage-exempt
 * Compose glue over [ComposerAffordances.isReadOnly] — a muted lock row that
 * replaces the input entirely so the guest can read but never post.
 */
@Composable
internal fun ComposerReadOnlyNotice(modifier: Modifier = Modifier) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Filled.Lock,
            contentDescription = null,
            tint = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.size(16.dp),
        )
        Text(
            text = stringResource(R.string.chat_composer_read_only),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.padding(start = MeeshySpacing.xs),
        )
    }
}

/**
 * Le bandeau qui REMPLACE le composeur quand l'écriture est fermée (#15269) : la conversation est terminée (cadenas), ou
 * Global attend les 18 ans du lecteur (sablier). Une zone statique, sans action, qui dit pourquoi — jamais un composeur grisé.
 */
@Composable
internal fun ComposerClosureNotice(closure: ComposerClosure, accentColor: androidx.compose.ui.graphics.Color, modifier: Modifier = Modifier) {
    val minor = closure == ComposerClosure.MINOR_GLOBAL
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = if (minor) Icons.Filled.HourglassEmpty else Icons.Filled.Lock,
            contentDescription = null,
            tint = if (minor) accentColor else MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.size(16.dp),
        )
        Text(
            text = stringResource(if (minor) R.string.chat_composer_minor_global else R.string.chat_composer_closed),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.padding(start = MeeshySpacing.xs),
        )
    }
}

/**
 * The composer of an end-to-end-encrypted conversation (#13110): the native Android
 * app neither seals nor opens libsignal yet (#13015), so nothing leaves it — the row
 * replaces the input and says where the conversation is written.
 */
@Composable
internal fun ComposerEndToEndNotice(modifier: Modifier = Modifier) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Filled.Lock,
            contentDescription = null,
            tint = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.size(16.dp),
        )
        Text(
            text = stringResource(R.string.chat_composer_end_to_end),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.padding(start = MeeshySpacing.xs),
        )
    }
}

/**
 * The live slow-mode posture for the composer, ticked once a second while a
 * cooldown is running. The ViewModel's [ChatViewModel.send] gate is authoritative;
 * this is the thin, coverage-exempt Compose glue that animates the countdown so the
 * send button re-enables the instant the interval clears. The ticker only spins
 * while slow mode is active for the viewer, so a normal conversation never pays for
 * a recomposition loop.
 */
@Composable
internal fun rememberComposerSlowMode(state: ChatUiState): SlowModeState {
    val throttled = (state.slowModeSeconds ?: 0) > 0 && !state.slowModeExempt
    val now by produceState(
        initialValue = System.currentTimeMillis(),
        throttled,
        state.lastSelfSentAtMillis,
    ) {
        value = System.currentTimeMillis()
        while (throttled) {
            delay(500)
            value = System.currentTimeMillis()
        }
    }
    return state.slowModeState(now)
}
