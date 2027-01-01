package me.meeshy.app.feed

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.feed.R
import me.meeshy.sdk.model.ContentRemovalReason
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La raison d'un geste de modération, dans la feuille qui la demande : [accepts] juge la saisie, et l'action part au premier
 * toucher, une seule fois.
 */
@Composable
internal fun ModerationReasonForm(
    title: String,
    hint: String,
    action: String,
    accepts: (String) -> Boolean,
    onCancel: () -> Unit,
    onSend: (String) -> Unit,
    note: String? = null,
    actionColor: Color = Color.Unspecified,
) {
    var reason by remember { mutableStateOf("") }
    var sent by remember { mutableStateOf(false) }
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg).padding(bottom = MeeshySpacing.xl),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(
            value = reason,
            onValueChange = { reason = it.take(ContentRemovalReason.MAX_LENGTH) },
            placeholder = { Text(hint) },
            modifier = Modifier.fillMaxWidth(),
        )
        note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MeeshyTheme.tokens.textSecondary) }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = onCancel) { Text(stringResource(R.string.feed_delete_cancel)) }
            TextButton(enabled = !sent && accepts(reason), onClick = { if (!sent) { sent = true; onSend(reason) } }) {
                Text(action, color = actionColor)
            }
        }
    }
}
