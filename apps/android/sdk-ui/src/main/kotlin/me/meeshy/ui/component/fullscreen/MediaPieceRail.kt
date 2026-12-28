package me.meeshy.ui.component.fullscreen

import androidx.annotation.StringRes
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import me.meeshy.sdk.model.fullscreen.FullscreenChromeSymbol
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons

/**
 * **Le nom d'une action de média, une fois pour toutes les surfaces** (#25206, `MediaPieceAction.label`, iOS) : les rails et
 * les menus ⋯ des pleins écrans, le menu d'une pièce, celui d'un message et celui d'un post lisent ce mot-ci.
 */
@get:StringRes
public val MediaPieceAction.labelRes: Int
    get() = when (this) {
        MediaPieceAction.REACT -> R.string.media_react_title
        MediaPieceAction.REPLY -> R.string.media_reply_title
        MediaPieceAction.FORWARD -> R.string.a11y_message_actions_forward
        MediaPieceAction.IMAGER -> R.string.media_imager_title
        MediaPieceAction.SAVE -> R.string.viewer_save
        MediaPieceAction.KEEP_IN_KERNEL -> R.string.viewer_keep_in_kernel
        MediaPieceAction.POST_IT -> R.string.message_postIt_title
        MediaPieceAction.SHARE -> R.string.viewer_share_outside
    }

/** Son icône, la même partout elle aussi. */
public val MediaPieceAction.icon: ImageVector
    get() = when (this) {
        MediaPieceAction.REACT -> FullscreenChromeSymbol.React.icon
        MediaPieceAction.REPLY -> FullscreenChromeSymbol.Reply.icon
        MediaPieceAction.FORWARD -> FullscreenChromeSymbol.Forward.icon
        MediaPieceAction.IMAGER -> FullscreenChromeSymbol.Imager.icon
        MediaPieceAction.SAVE -> FullscreenChromeSymbol.Save.icon
        MediaPieceAction.KEEP_IN_KERNEL -> MeeshyIcons.Lock
        MediaPieceAction.POST_IT -> FullscreenChromeSymbol.Compose.icon
        MediaPieceAction.SHARE -> FullscreenChromeSymbol.Share.icon
    }

/** Ce que l'écran sait de son rail : la bande ou la barre ouverte, une sortie en cours, les verbes propres à son média. */
internal data class MediaPieceRailState(
    val isReactionOpen: Boolean = false,
    val isReplyOpen: Boolean = false,
    /** Un enregistrement ou un partage est en cours : « Enregistrer » le dit et ne repart pas. */
    val isBusy: Boolean = false,
    @StringRes val replyHint: Int? = null,
    @StringRes val kernelHint: Int? = null,
)

/**
 * **Le rail d'actions d'un média en plein écran** : des disques de verre adaptatifs, dans l'ordre reçu de
 * [me.meeshy.sdk.model.piece.MediaPieceActionLaw.actions]. Une liste vide ne pose rien ; dans une fenêtre trop basse
 * (téléphone couché) il défile au lieu de recouvrir le reste.
 */
@Composable
internal fun MediaPieceRail(
    actions: List<MediaPieceAction>,
    onAction: (MediaPieceAction) -> Unit,
    modifier: Modifier = Modifier,
    state: MediaPieceRailState = MediaPieceRailState(),
) {
    if (actions.isEmpty()) return
    FullscreenActionRail(modifier = modifier.verticalScroll(rememberScrollState())) {
        actions.forEach { action -> MediaPieceRailButton(action, state) { onAction(action) } }
    }
}

@Composable
private fun MediaPieceRailButton(action: MediaPieceAction, state: MediaPieceRailState, onClick: () -> Unit) {
    val style = FullscreenActionStyle.Disc(FullscreenChromeTone.Adaptive)
    val label = stringResource(action.labelRes)
    val hint = action.railHint(state)?.let { stringResource(it) }
    when (action) {
        MediaPieceAction.REACT ->
            FullscreenReactAction(isOpen = state.isReactionOpen, onClick = onClick, label = label, hint = hint, style = style)
        MediaPieceAction.REPLY ->
            FullscreenReplyAction(isOpen = state.isReplyOpen, onClick = onClick, label = label, hint = hint, style = style)
        MediaPieceAction.SAVE -> FullscreenActionButton(
            icon = action.icon,
            label = if (state.isBusy) stringResource(R.string.viewer_saving) else label,
            onClick = { if (!state.isBusy) onClick() },
            hint = hint,
            style = style,
        )
        else -> FullscreenActionButton(icon = action.icon, label = label, onClick = onClick, hint = hint, style = style)
    }
}

@StringRes
private fun MediaPieceAction.railHint(state: MediaPieceRailState): Int? = when (this) {
    MediaPieceAction.REACT -> R.string.media_react_hint
    MediaPieceAction.REPLY -> state.replyHint
    MediaPieceAction.FORWARD -> R.string.media_forward_rail_hint
    MediaPieceAction.IMAGER -> R.string.media_imager_rail_hint
    MediaPieceAction.SAVE -> R.string.media_save_rail_hint
    MediaPieceAction.KEEP_IN_KERNEL -> state.kernelHint
    MediaPieceAction.POST_IT -> R.string.media_compose_hint
    MediaPieceAction.SHARE -> null
}
