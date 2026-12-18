package me.meeshy.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.settings.R
import me.meeshy.ui.component.settings.SettingsCard
import me.meeshy.ui.component.settings.SettingsInfo
import me.meeshy.ui.component.settings.SettingsInfoOverlay
import me.meeshy.ui.component.settings.SettingsSectionHeader
import me.meeshy.ui.component.settings.SettingsSwitchRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

/**
 * « Appels » de la Confidentialité (iOS `PrivacySettingsView.callsSection`, #22325) : « Masquer mon adresse IP » force le
 * relais TURN sur toutes les connexions d'appel — le correspondant ne voit que l'adresse du relais Meeshy. Réglage de
 * l'APPAREIL (l'adresse à cacher est celle de ce téléphone), coupé par défaut ; la note du (i) dit que la connexion peut
 * être un peu plus lente.
 */
@Composable
internal fun PrivacyCallAddressSection(hidesAddress: Boolean, onChange: (Boolean) -> Unit) {
    val tint = MeeshyPalette.TileBlue
    val title = stringResource(R.string.settings_privacy_calls_hide_ip)
    val info = SettingsInfo(
        id = "privacy.call_hide_ip",
        title = title,
        message = stringResource(R.string.settings_privacy_calls_hide_ip_info),
        question = stringResource(R.string.settings_privacy_calls_hide_ip_question),
    )
    var presented by remember { mutableStateOf<SettingsInfo?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        SettingsSectionHeader(
            title = stringResource(R.string.settings_privacy_calls),
            icon = MeeshyIcons.Call,
            color = tint,
        )
        SettingsCard(tint = tint) {
            SettingsSwitchRow(
                icon = MeeshyIcons.EyeOffFilled,
                title = title,
                color = tint,
                checked = hidesAddress,
                onCheckedChange = onChange,
                info = info,
                onInfo = { presented = it },
            )
        }
    }
    SettingsInfoOverlay(info = presented, onDismiss = { presented = null })
}
