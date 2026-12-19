package me.meeshy.ui.component.viewer

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.fullscreen.FullscreenChromeSymbol
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction
import me.meeshy.ui.R
import me.meeshy.ui.component.fullscreen.FullscreenChromeButton
import me.meeshy.ui.component.fullscreen.FullscreenChromeDimens
import me.meeshy.ui.component.fullscreen.icon
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyObjectMenuAlignment
import me.meeshy.ui.component.kit.MeeshyObjectMenuAnchorState
import me.meeshy.ui.component.kit.MeeshyObjectMenuEdge
import me.meeshy.ui.component.kit.MeeshyObjectMenuHost
import me.meeshy.ui.component.kit.MeeshyObjectMenuItem
import me.meeshy.ui.component.kit.meeshyObjectMenuAnchor
import me.meeshy.ui.component.kit.rememberMeeshyObjectMenuAnchorState
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

/**
 * **Le menu ⋯ d'une visionneuse, posé DANS la visionneuse** (#21926). Le menu déroulant de Material est une fenêtre
 * surgissante qui se place d'après le cadre visible de la fenêtre-mère ; celle d'une visionneuse a `FLAG_LAYOUT_NO_LIMITS`,
 * donc un cadre sans bord, et sous Android 9 le menu partait hors de l'écran (seul « Pa[rtager] » restait visible). Le menu
 * d'objet du kit se dessine dans l'arbre de la visionneuse, ancré au ⋯ et borné par elle : il tient toujours dans l'écran.
 */
@Stable
internal class ImageViewerMenu(val anchor: MeeshyObjectMenuAnchorState) {
    var isOpen: Boolean by mutableStateOf(false)
}

@Composable
internal fun rememberImageViewerMenu(): ImageViewerMenu {
    val anchor = rememberMeeshyObjectMenuAnchorState()
    return remember(anchor) { ImageViewerMenu(anchor) }
}

/** Le disque ⋯ ; pendant une sortie il porte un anneau et s'annonce « Enregistrement… ». */
@Composable
internal fun ImageViewerMoreButton(menu: ImageViewerMenu, isBusy: Boolean) {
    val savingLabel = stringResource(R.string.viewer_saving)
    Box {
        FullscreenChromeButton(
            icon = FullscreenChromeSymbol.More.icon,
            label = stringResource(R.string.viewer_more),
            onClick = { if (!isBusy) menu.isOpen = true },
            modifier = Modifier
                .meeshyObjectMenuAnchor(menu.anchor)
                .semantics { if (isBusy) stateDescription = savingLabel },
        )
        if (isBusy) {
            CircularProgressIndicator(
                color = MeeshyPalette.White,
                strokeWidth = 2.dp,
                modifier = Modifier
                    .align(Alignment.Center)
                    .size(FullscreenChromeDimens.discDiameter),
            )
        }
    }
}

/** Le menu lui-même, à poser dans la boîte racine de la visionneuse, après son contenu : il la remplit pour s'y borner. */
@Composable
internal fun BoxScope.ImageViewerMenuHost(
    menu: ImageViewerMenu,
    entries: List<MediaGalleryAction>,
    onSelect: (MediaGalleryAction) -> Unit,
) {
    val items = entries.map { entry -> entry.menuItem() }
    MeeshyObjectMenuHost(
        open = menu.isOpen && entries.isNotEmpty(),
        label = stringResource(R.string.viewer_more),
        items = items,
        anchor = menu.anchor,
        onSelect = { id ->
            menu.isOpen = false
            entries.firstOrNull { it.name == id }?.let(onSelect)
        },
        onDismissRequest = { menu.isOpen = false },
        modifier = Modifier.matchParentSize(),
        preferredEdge = MeeshyObjectMenuEdge.Below,
        alignment = MeeshyObjectMenuAlignment.End,
        tone = MeeshyGlassTone.Plain,
    )
}

@Composable
private fun MediaGalleryAction.menuItem(): MeeshyObjectMenuItem {
    val (title, icon) = when (this) {
        MediaGalleryAction.SAVE -> stringResource(R.string.viewer_save) to FullscreenChromeSymbol.Save.icon
        MediaGalleryAction.KEEP_IN_KERNEL -> stringResource(R.string.viewer_keep_in_kernel) to MeeshyIcons.Lock
        MediaGalleryAction.IMAGER -> stringResource(R.string.media_imager_title) to FullscreenChromeSymbol.Imager.icon
        MediaGalleryAction.FORWARD -> stringResource(R.string.a11y_message_actions_forward) to FullscreenChromeSymbol.Forward.icon
        MediaGalleryAction.SHARE -> stringResource(R.string.viewer_share_outside) to FullscreenChromeSymbol.Share.icon
        MediaGalleryAction.REACT -> stringResource(R.string.media_react_title) to FullscreenChromeSymbol.React.icon
        MediaGalleryAction.REPLY -> stringResource(R.string.media_reply_title) to FullscreenChromeSymbol.Reply.icon
    }
    return MeeshyObjectMenuItem(id = name, title = title, icon = icon)
}

/** Une sortie de la vidéo ou de la visionneuse sans hôte d'actions, dans la langue du menu. */
internal fun ImageViewerExit.asMenuAction(): MediaGalleryAction = when (this) {
    ImageViewerExit.Save -> MediaGalleryAction.SAVE
    ImageViewerExit.Share -> MediaGalleryAction.SHARE
}

internal fun MediaGalleryAction.asExit(): ImageViewerExit? = when (this) {
    MediaGalleryAction.SAVE -> ImageViewerExit.Save
    MediaGalleryAction.SHARE -> ImageViewerExit.Share
    else -> null
}
