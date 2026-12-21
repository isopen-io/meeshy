package me.meeshy.app.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.syncpill.SyncPillPreferences
import me.meeshy.sdk.syncpill.SyncPillPreferencesStore
import me.meeshy.ui.component.settings.SettingsCard
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le réglage local de la pastille (#25340) : un magasin d'appareil, jamais envoyé au serveur. */
@HiltViewModel
class SyncPillSettingsViewModel @Inject constructor(
    private val store: SyncPillPreferencesStore,
) : ViewModel() {
    val preferences: StateFlow<SyncPillPreferences> = store.preferences

    fun update(transform: (SyncPillPreferences) -> SyncPillPreferences) = store.update(transform)
}

/**
 * **« PASTILLE DE SYNCHRONISATION »** (#25340), Réglages › Notifications — iso d'iOS `SyncPillSettingsSection` (#25336)
 * et du web (#25339). Chaque famille se coupe ; la frappe se règle selon OÙ l'on écrit, l'Inbox seule par défaut. Les
 * envois échoués et les alertes des proches n'ont pas d'interrupteur : ils s'affichent toujours. Le pied d'iOS qui le
 * dit n'est pas repris — le cliquet d'épure de `feature/settings` n'admet aucune explication de plus.
 */
@Composable
internal fun SyncPillSettingsSection(viewModel: SyncPillSettingsViewModel = hiltViewModel()) {
    val preferences by viewModel.preferences.collectAsStateWithLifecycle()
    SyncPillSettingsContent(preferences = preferences, onChange = viewModel::update)
}

@Composable
internal fun SyncPillSettingsContent(
    preferences: SyncPillPreferences,
    onChange: ((SyncPillPreferences) -> SyncPillPreferences) -> Unit,
) {
    Column {
        Text(
            text = stringResource(R.string.settings_sync_pill_title),
            style = MaterialTheme.typography.labelMedium,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier
                .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs)
                .semantics { heading() },
        )
        SettingsCard(tint = MeeshyPalette.Indigo500) {
            NotificationToggleRow(
                label = stringResource(R.string.settings_sync_pill_typing_direct),
                checked = preferences.typingInDirect,
                onCheckedChange = { on -> onChange { it.copy(typingInDirect = on) } },
                icon = MeeshyIcons.ChatBubble,
                color = MeeshyPalette.Indigo500,
            )
            NotificationToggleRow(
                label = stringResource(R.string.settings_sync_pill_typing_groups),
                checked = preferences.typingInGroups,
                onCheckedChange = { on -> onChange { it.copy(typingInGroups = on) } },
                icon = MeeshyIcons.GroupFilled,
                color = MeeshyPalette.Indigo500,
            )
            NotificationToggleRow(
                label = stringResource(R.string.settings_sync_pill_typing_communities),
                checked = preferences.typingInCommunities,
                onCheckedChange = { on -> onChange { it.copy(typingInCommunities = on) } },
                icon = MeeshyIcons.Campaign,
                color = MeeshyPalette.Indigo500,
            )
            NotificationToggleRow(
                label = stringResource(R.string.settings_sync_pill_connection),
                checked = preferences.showsConnection,
                onCheckedChange = { on -> onChange { it.copy(showsConnection = on) } },
                icon = MeeshyIcons.Wifi,
                color = MeeshyPalette.Info,
            )
            NotificationToggleRow(
                label = stringResource(R.string.settings_sync_pill_outbox),
                checked = preferences.showsOutbox,
                onCheckedChange = { on -> onChange { it.copy(showsOutbox = on) } },
                icon = MeeshyIcons.Send,
                color = MeeshyPalette.Info,
            )
            NotificationToggleRow(
                label = stringResource(R.string.settings_sync_pill_close_ones),
                checked = preferences.showsCloseOnes,
                onCheckedChange = { on -> onChange { it.copy(showsCloseOnes = on) } },
                icon = MeeshyIcons.HeartFilled,
                color = MeeshyPalette.Error,
            )
            NotificationToggleRow(
                label = stringResource(R.string.settings_sync_pill_game),
                checked = preferences.showsGame,
                onCheckedChange = { on -> onChange { it.copy(showsGame = on) } },
                icon = MeeshyIcons.Trophy,
                color = MeeshyPalette.Amber500,
            )
        }
    }
}
