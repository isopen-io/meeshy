package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.component.composer.ComposerKernelDelivery
import me.meeshy.ui.component.composer.ComposerKernelPage
import me.meeshy.ui.component.composer.LocalComposerPanelPageSearch

/**
 * Ce que l'hôte monte DANS les onglets du panneau d'ajout (#24440) ; un onglet absent de la carte garde sa porte. Stickers et Position
 * reçoivent la recherche du panneau (#26246) : [searches] tient leur texte.
 */
internal fun composerPanelPages(
    searches: ComposerPanelSearches,
    tint: Color,
    poll: (@Composable (current: Boolean, onSent: () -> Unit) -> Unit)?,
    place: (@Composable (current: Boolean, onDone: () -> Unit) -> Unit)?,
    contact: @Composable (current: Boolean) -> Unit,
    stickers: (@Composable (current: Boolean) -> Unit)?,
    files: (@Composable (current: Boolean) -> Unit)?,
    onDone: () -> Unit,
): Map<ComposerDrawerTab, @Composable (current: Boolean) -> Unit> = buildMap {
    poll?.let { page -> put(ComposerDrawerTab.Poll) { current -> page(current, onDone) } }
    stickers?.let { page -> put(ComposerDrawerTab.Stickers) { current -> Searched(searches, ComposerDrawerTab.Stickers, tint) { page(current) } } }
    place?.let { page ->
        put(ComposerDrawerTab.Location) { current -> Searched(searches, ComposerDrawerTab.Location, tint) { page(current, onDone) } }
    }
    files?.let { page -> put(ComposerDrawerTab.Meeshy, page) }
    put(ComposerDrawerTab.Contact, contact)
}

/** L'onglet My Kernel (#24444) : la page de l'application, avec la recherche du panneau et l'accent de la conversation ; [isOpen] = le panneau est ouvert. */
internal fun composerKernelTab(
    page: ComposerKernelPage,
    searches: ComposerPanelSearches,
    tint: Color,
    isOpen: Boolean,
    onClosePanel: () -> Unit,
    onPick: ComposerKernelDelivery,
): @Composable (current: Boolean, onLeave: () -> Unit) -> Unit = { current, onLeave ->
    Searched(searches, ComposerDrawerTab.Kernel, tint) { page(current && isOpen, tint, onLeave, onClosePanel, onPick) }
}

@Composable
private fun Searched(searches: ComposerPanelSearches, tab: ComposerDrawerTab, tint: Color, page: @Composable () -> Unit) =
    CompositionLocalProvider(LocalComposerPanelPageSearch provides searches.rememberPageSearch(tab, tint), content = page)
