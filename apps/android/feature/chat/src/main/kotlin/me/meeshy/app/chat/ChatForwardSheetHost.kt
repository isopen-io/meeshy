package me.meeshy.app.chat

import android.content.Context
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import me.meeshy.app.chat.export.CardDiscussion
import me.meeshy.app.chat.share.ShareHostActions
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La feuille d'envoi du fil (#13469) : Envoyer, c'est DANS Meeshy ; Partager, au-dehors (#25206). Elle est la seule porte de
 * « Partager » pour un message comme pour une pièce, et celle d'« Ajouter au Kernel » et d'« Imager la discussion ».
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatForwardSheetHost(
    forward: ForwardUiState,
    state: ChatUiState,
    actions: ChatHostActions,
    accentColor: Color,
    onImageDiscussion: (endingAt: String) -> Unit,
) {
    val context = LocalContext.current
    val discussionEnd = remember(forward, state.messages) { CardDiscussion.offeredEnd(forward, state.messages, System.currentTimeMillis()) }
    val leaving = remember(forward, state.messages, state.isEndToEnd) {
        forward.shareOut(state.messages, state.isEndToEnd, System.currentTimeMillis())
    }
    ModalBottomSheet(
        onDismissRequest = actions.closeForward,
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
    ) {
        ShareSheet(
            forward = forward,
            accentColor = accentColor,
            actions = ShareSheetActions(
                onQueryChange = actions.onForwardQueryChange,
                onToggle = { recipient -> recipient.conversationId?.let(actions.toggleForwardRecipient) },
                onCaptionChange = actions.onForwardCaptionChange,
                onDurationChange = actions.onForwardDurationChange,
                onSend = actions.sendForward,
                onDismiss = actions.closeForward,
                onShareOut = leaving?.let { out -> { actions.closeForward(); actions.shareOutside(context, out) } },
                onImageDiscussion = discussionEnd?.let { id -> { actions.closeForward(); onImageDiscussion(id) } },
                onKeepInKernel = forwardKernelKeep(forward, state, actions.closeForward),
            ),
            modifier = Modifier.navigationBarsPadding(),
            leaving = leaving,
        )
    }
}

/** Le texte part tout de suite ; un fichier passe par le téléchargement du fil, qui relit la loi avant de le remettre. */
private fun ChatHostActions.shareOutside(context: Context, out: SendSheetShareOut) {
    when (out) {
        is SendSheetShareOut.Text -> ShareHostActions.shareOut(context, out.text)
        is SendSheetShareOut.File -> onFileAttachmentShare(out.messageId, out.attachmentId, out.caption)
    }
}

/** « Ajouter au Kernel » de ce qui part (#26192, #26055) : le message entier, sinon sa seule pièce ; `null` quand rien ne s'y garde. */
@Composable
private fun forwardKernelKeep(forward: ForwardUiState, state: ChatUiState, close: () -> Unit): (() -> Unit)? {
    val kernelKeep = LocalKernelKeep.current
    val kernelOffered = kernelKeepOffered()
    val threadKeep = LocalChatKernelKeep.current
    val piece = remember(kernelOffered, forward, state.messages, state.isEndToEnd) {
        if (kernelOffered) forward.kernelKeepRequest(state.messages, state.isEndToEnd, System.currentTimeMillis()) else null
    }
    val keepsWhole = keepsWholeMessage(forward.wholeMessageId, kernelOffered, state)
    if (!keepsWhole && piece == null) return null
    return {
        val whole = if (keepsWhole) threadKeep?.source(forward.sourceMessageId) else null
        close()
        kernelKeep.keepMessage(whole, piece)
    }
}
