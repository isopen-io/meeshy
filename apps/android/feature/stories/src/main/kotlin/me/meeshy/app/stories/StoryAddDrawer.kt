package me.meeshy.app.stories

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.stories.R
import me.meeshy.ui.component.composer.AttachmentTileKind
import me.meeshy.ui.component.composer.ComposerAttachmentLadder
import me.meeshy.ui.component.composer.ComposerAttachmentTray
import me.meeshy.ui.component.composer.ComposerDrawerTabs

/**
 * Les gestes que le tiroir d'ajout du studio rappelle (#23034) : la photothèque et les fichiers du système, la caméra de la
 * scène ([camera] `null` quand la scène n'en sert pas), et la feuille des stickers, qui prend la place du tiroir.
 */
internal class StoryAddDoors(
    val library: () -> Unit,
    val files: () -> Unit,
    val camera: (() -> Unit)?,
    val stickers: () -> Unit,
)

/**
 * **Le tiroir d'ajout du studio** (#23034, décision S1 de `docs/product/panneau-d-ajout-vue-finale.md`) : le MÊME composant
 * que la barre de saisie, [ComposerAttachmentTray], monté dans la feuille ancrée sous la scène. Seul le contenant change.
 * Ses tuiles viennent de [ComposerAttachmentLadder.sceneTiles] : ce que la diapo sélectionnée sait encore recevoir, rien de
 * plus (loi 4). Un média choisi se pose sur la scène et referme le tiroir ; le sticker ouvre sa feuille à la place.
 */
@Composable
internal fun StoryAddDrawer(state: StoryComposerUiState, doors: StoryAddDoors, onDone: () -> Unit) {
    val picksMedia = state.deck.selectedCanAddMedia
    val posesStickers = state.deck.selectedCanAddSticker
    val cameraServed = doors.camera != null
    val tiles = remember(picksMedia, cameraServed, posesStickers) {
        ComposerAttachmentLadder.sceneTiles(picksMedia = picksMedia, cameraServed = cameraServed, posesStickers = posesStickers)
    }
    val tabs = remember(tiles) { ComposerDrawerTabs.tabs(recentMedia = false, emoji = false, plusTiles = tiles) }
    SelectionSheetColumn(stringResource(R.string.composer_add_panel_scene_title), onDone) {
        ComposerAttachmentTray(
            tabs = tabs,
            tiles = tiles,
            onTileClick = { kind -> doors.open(kind, onDone) },
        )
    }
}

private fun StoryAddDoors.open(kind: AttachmentTileKind, onDone: () -> Unit) {
    val poses: (() -> Unit)? = when (kind) {
        AttachmentTileKind.Photo -> library
        AttachmentTileKind.Camera -> camera
        AttachmentTileKind.File -> files
        AttachmentTileKind.Sticker -> return stickers()
        AttachmentTileKind.Contact, AttachmentTileKind.Poll, AttachmentTileKind.Location -> null
    }
    if (poses == null) return
    onDone()
    poses()
}
