package me.meeshy.app.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.settings.SettingsHubRow
import me.meeshy.sdk.model.settings.SettingsHubRowId
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

/**
 * Notifications (iOS bloc `.notifications`) : UNE rangée qui ouvre l'écran des notifications. Push, sons, vibrations
 * et types vivent là-bas, à un seul endroit, et rien n'est grisé sur le hub.
 */
@Composable
internal fun SettingsNotificationsSection(rows: List<SettingsHubRow>, onOpenNotificationSettings: () -> Unit) {
    val tint = MeeshyPalette.Error
    SettingsGroup(stringResource(R.string.settings_section_notifications), MeeshyIcons.BellFilled, tint) {
        SettingsRows(rows, tint) { row ->
            if (row.id == SettingsHubRowId.NOTIFICATIONS) {
                SettingsChevronRow(MeeshyIcons.BellFilled, stringResource(R.string.settings_notifications_title), tint, onOpenNotificationSettings)
            }
        }
    }
}

/** Agent Meeshy (iOS bloc `.agent`, #24284) : UNE rangée qui ouvre l'écran de l'agent, activé ou non. */
@Composable
internal fun SettingsAgentSection(rows: List<SettingsHubRow>, onOpenAgent: () -> Unit) {
    val tint = MeeshyPalette.Indigo500
    SettingsGroup(stringResource(R.string.agent_title), MeeshyIcons.Sparkles, tint) {
        SettingsRows(rows, tint) { row ->
            if (row.id == SettingsHubRowId.AGENT) {
                SettingsChevronRow(
                    MeeshyIcons.Sparkles, stringResource(R.string.agent_title), tint, onOpenAgent,
                    onClickLabel = stringResource(R.string.agent_a11y_row_hint),
                )
            }
        }
    }
}

/** Médias (iOS bloc `.media`) : la politique de téléchargement des médias. */
@Composable
internal fun SettingsMediaSection(rows: List<SettingsHubRow>, onOpenAutoDownload: () -> Unit) {
    val tint = MeeshyPalette.Warning
    SettingsGroup(stringResource(R.string.settings_section_media), MeeshyIcons.Download, tint) {
        SettingsRows(rows, tint) { row ->
            if (row.id == SettingsHubRowId.MEDIA_DOWNLOAD) {
                SettingsChevronRow(MeeshyIcons.Download, stringResource(R.string.settings_media_download), tint, onOpenAutoDownload)
            }
        }
    }
}

/** Fonctions de l'interface (iOS bloc `.interfaceFeatures`, en annexe) : Lentille, modes de lecture, Rivière. */
@Composable
internal fun SettingsInterfaceFeaturesSection(rows: List<SettingsHubRow>) {
    val tint = MeeshyPalette.Indigo400
    SettingsGroup(stringResource(R.string.settings_section_interface_features), MeeshyIcons.Tune, tint) {
        SettingsRows(rows, tint) { row ->
            if (row.id == SettingsHubRowId.INTERFACE_FEATURES) InterfaceFeatureRows(separatorTint = tint)
        }
    }
}

/** Données et stockage (iOS bloc `.dataStorage`, en annexe) : stockage, export des données. */
@Composable
internal fun SettingsDataStorageSection(
    rows: List<SettingsHubRow>,
    onOpenMediaCache: () -> Unit,
    onOpenDataExport: () -> Unit,
) {
    val tint = MeeshyPalette.Warning
    SettingsGroup(stringResource(R.string.settings_section_data_storage), MeeshyIcons.Storage, tint) {
        SettingsRows(rows, tint) { row ->
            when (row.id) {
                SettingsHubRowId.STORAGE -> SettingsChevronRow(MeeshyIcons.Storage, stringResource(R.string.settings_storage), tint, onOpenMediaCache)
                SettingsHubRowId.EXPORT_DATA -> SettingsChevronRow(MeeshyIcons.Share, stringResource(R.string.settings_export_data), tint, onOpenDataExport)
                else -> Unit
            }
        }
    }
}
