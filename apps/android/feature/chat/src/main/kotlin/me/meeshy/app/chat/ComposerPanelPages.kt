package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import me.meeshy.ui.component.composer.ComposerDrawerTab

/** Ce que l'hôte monte DANS les onglets du panneau d'ajout (#24440) ; un onglet absent de la carte garde sa porte. */
internal fun composerPanelPages(
    poll: (@Composable (current: Boolean, onSent: () -> Unit) -> Unit)?,
    place: (@Composable (current: Boolean, onDone: () -> Unit) -> Unit)?,
    contact: @Composable (current: Boolean) -> Unit,
    stickers: (@Composable (current: Boolean) -> Unit)?,
    onDone: () -> Unit,
): Map<ComposerDrawerTab, @Composable (current: Boolean) -> Unit> = buildMap {
    poll?.let { page -> put(ComposerDrawerTab.Poll) { current -> page(current, onDone) } }
    stickers?.let { page -> put(ComposerDrawerTab.Stickers, page) }
    place?.let { page -> put(ComposerDrawerTab.Location) { current -> page(current, onDone) } }
    put(ComposerDrawerTab.Contact, contact)
}
