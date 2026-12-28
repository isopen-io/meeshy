package me.meeshy.app.chat.piece

import androidx.annotation.StringRes
import androidx.compose.ui.graphics.vector.ImageVector
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.sdk.model.piece.MessagePieceTarget
import me.meeshy.ui.component.fullscreen.icon
import me.meeshy.ui.component.fullscreen.labelRes
import me.meeshy.ui.icons.MeeshyIcons

/** Le mot d'une action du menu : un geste de média le prend dans la table unique (#25206), jamais ici. */
@StringRes
internal fun pieceActionLabel(action: MessagePieceTarget.Action): Int = when (action) {
    MessagePieceTarget.Action.REPLY, MessagePieceTarget.Action.FORWARD,
    MessagePieceTarget.Action.SAVE, MessagePieceTarget.Action.KEEP_IN_KERNEL,
    -> action.mediaPiece.labelRes
    MessagePieceTarget.Action.COPY -> R.string.chat_action_copy
    MessagePieceTarget.Action.DELETE -> R.string.piece_action_delete
    MessagePieceTarget.Action.WHOLE_MESSAGE -> R.string.piece_whole_message
}

internal fun pieceActionIcon(action: MessagePieceTarget.Action): ImageVector = when (action) {
    MessagePieceTarget.Action.REPLY, MessagePieceTarget.Action.FORWARD,
    MessagePieceTarget.Action.SAVE, MessagePieceTarget.Action.KEEP_IN_KERNEL,
    -> action.mediaPiece.icon
    MessagePieceTarget.Action.COPY -> MeeshyIcons.Copy
    MessagePieceTarget.Action.DELETE -> MeeshyIcons.Delete
    MessagePieceTarget.Action.WHOLE_MESSAGE -> MeeshyIcons.Article
}

private val MessagePieceTarget.Action.mediaPiece: MediaPieceAction
    get() = requireNotNull(media) { "$this n'est pas un geste de média" }
