package me.meeshy.app.chat.export

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.feature.chat.R
import me.meeshy.ui.component.export.ExportAnnouncement
import me.meeshy.ui.component.export.ExportAnnouncer
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonActivation
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** La barre de l'atelier : fermer, au hasard, et ce qui sert rarement derrière « ⋯ ». */
@Composable
internal fun ImagerBar(state: CardExportState, announcer: ExportAnnouncer, onClose: () -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        MeeshyGlassButton(
            icon = MeeshyIcons.Close,
            label = stringResource(R.string.export_card_cancel),
            onClick = onClose,
            size = MeeshyGlassButtonSize.S36,
        )
        Text(
            stringResource(R.string.export_card_title), color = MeeshyTheme.tokens.textPrimary,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            modifier = Modifier.weight(1f),
        )
        MeeshyGlassButton(
            icon = MeeshyIcons.Shuffle,
            label = stringResource(R.string.export_card_random),
            onClick = { state.format = state.format.shuffled(CardTemplates.random()) },
            size = MeeshyGlassButtonSize.S36,
        )
        ImagerMenu(state, announcer)
    }
}

@Composable
private fun ImagerMenu(state: CardExportState, announcer: ExportAnnouncer) {
    val haptics = rememberMeeshyHaptics()
    val defaultSaved = stringResource(R.string.export_announce_defaultSaved)
    var open by remember { mutableStateOf(false) }
    Box {
        MeeshyGlassButton(
            icon = MeeshyIcons.MoreHorizontal,
            label = stringResource(R.string.imager_more),
            onClick = { open = true },
            size = MeeshyGlassButtonSize.S36,
            activation = MeeshyGlassButtonActivation.Selected(open),
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.export_card_gallery_title)) },
                leadingIcon = { Icon(MeeshyIcons.GridView, contentDescription = null) },
                onClick = {
                    open = false
                    haptics.light()
                    state.galleryOpen = true
                },
            )
            if (!state.isDefault) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.export_card_default_save)) },
                    leadingIcon = { Icon(MeeshyIcons.Bookmark, contentDescription = null) },
                    onClick = {
                        open = false
                        state.saveAsDefault()
                        haptics.success()
                        announcer.announce(ExportAnnouncement(defaultSaved))
                    },
                )
            }
        }
    }
}
