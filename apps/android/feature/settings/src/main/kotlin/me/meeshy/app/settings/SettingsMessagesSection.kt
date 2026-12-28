package me.meeshy.app.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.settings.SettingsHubRow
import me.meeshy.sdk.model.settings.SettingsHubRowId
import me.meeshy.ui.component.settings.SettingsInfo
import me.meeshy.ui.component.settings.SettingsInfoOverlay
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Messages (iOS `SettingsBlockID.messages`) : l'interrupteur des réponses suggérées (D4 #22886, #22911), activé par
 * défaut et synchronisé entre appareils, dans la teinte et sous les icônes du bloc iOS.
 */
@Composable
internal fun SettingsMessagesSection(rows: List<SettingsHubRow>, viewModel: MessageSettingsViewModel = hiltViewModel()) {
    val suggestedReplies by viewModel.suggestedReplies.collectAsStateWithLifecycle()
    SettingsMessagesCard(rows, suggestedReplies = suggestedReplies, onSuggestedReplies = viewModel::setSuggestedReplies)
}

/** La carte sans état : le (i) dit en une ligne que les suggestions naissent et meurent sur l'appareil. */
@Composable
internal fun SettingsMessagesCard(
    rows: List<SettingsHubRow>,
    suggestedReplies: Boolean,
    onSuggestedReplies: (Boolean) -> Unit,
) {
    val tint = MeeshyPalette.TileSky
    val title = stringResource(R.string.settings_messages_suggested_replies)
    val info = SettingsInfo(
        id = "messages.suggested_replies",
        title = title,
        message = stringResource(R.string.settings_messages_suggested_replies_note),
        question = stringResource(R.string.settings_messages_suggested_replies_question),
    )
    var presented by remember { mutableStateOf<SettingsInfo?>(null) }
    SettingsGroup(stringResource(R.string.settings_section_messages), MeeshyIcons.ForumFilled, tint) {
        SettingsRows(rows, tint) { row ->
            if (row.id == SettingsHubRowId.SUGGESTED_REPLIES) {
                NotificationToggleRow(
                    label = title,
                    checked = suggestedReplies,
                    onCheckedChange = onSuggestedReplies,
                    icon = MeeshyIcons.Chat,
                    color = tint,
                    info = info,
                    onInfo = { presented = it },
                )
            }
        }
    }
    SettingsInfoOverlay(info = presented, onDismiss = { presented = null })
}
