package me.meeshy.app.chat

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import me.meeshy.feature.chat.R
import me.meeshy.ui.theme.MeeshySpacing

@Composable
internal fun VoicemailLinkCaption(leftAfterCall: String, isOutgoing: Boolean) {
    val spoken = stringResource(R.string.chat_voicemail_left_after_call, leftAfterCall)
    Text(
        text = stringResource(R.string.chat_voicemail_left),
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = if (isOutgoing) TextAlign.End else TextAlign.Start,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg)
            .semantics(mergeDescendants = true) { contentDescription = spoken },
    )
}
