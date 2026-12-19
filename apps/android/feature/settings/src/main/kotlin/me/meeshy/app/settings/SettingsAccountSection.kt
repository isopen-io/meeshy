package me.meeshy.app.settings

import me.meeshy.ui.icons.MeeshyIcons
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.settings.SettingsHubRow
import me.meeshy.sdk.model.settings.SettingsHubRowId
import me.meeshy.ui.theme.MeeshyPalette

/** Compte (iOS `SettingsLayout` bloc `.account`) : Confidentialité, Sécurité (hub), Utilisateurs bloqués. La suppression du compte vit seule, en pied. */
@Composable
internal fun SettingsAccountSection(
    rows: List<SettingsHubRow>,
    onOpenPrivacy: () -> Unit,
    onOpenSecurity: () -> Unit,
    onOpenBlockedUsers: () -> Unit,
) {
    val tint = MeeshyPalette.TrackingAccent
    SettingsGroup(stringResource(R.string.settings_section_account), MeeshyIcons.AccountFilled, tint) {
        SettingsRows(rows, tint) { row ->
            when (row.id) {
                SettingsHubRowId.PRIVACY ->
                    SettingsChevronRow(MeeshyIcons.LockFilled, stringResource(R.string.settings_privacy_title), MeeshyPalette.Indigo500, onOpenPrivacy)
                SettingsHubRowId.SECURITY ->
                    SettingsChevronRow(MeeshyIcons.ShieldFilled, stringResource(R.string.settings_security), MeeshyPalette.Info, onOpenSecurity, subtitle = stringResource(R.string.settings_security_orientation))
                SettingsHubRowId.BLOCKED_USERS ->
                    SettingsChevronRow(MeeshyIcons.Block, stringResource(R.string.settings_blocked_users), MeeshyPalette.Error, onOpenBlockedUsers)
                else -> Unit
            }
        }
    }
}
