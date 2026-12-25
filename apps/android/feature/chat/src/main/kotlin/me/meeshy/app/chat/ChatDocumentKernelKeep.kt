package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import me.meeshy.app.chat.fileviewer.FileViewerRequest
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered

/**
 * Le geste « Ajouter au Kernel » de la fiche du document ouvert (#24616) : la fiche se referme, puis la garde prend la
 * suite. Relu à chaque état du fil : un message retiré ou échu pendant la lecture emporte le verbe avec lui. [hub] : le
 * document vient du hub, dont le fil n'a peut-être pas chargé le message.
 */
@Composable
internal fun rememberDocumentKernelKeep(
    opened: FileViewerRequest?,
    state: ChatUiState,
    hub: HubDocument? = null,
    onLeave: () -> Unit,
): (() -> Unit)? {
    val keeping = LocalKernelKeep.current
    val offered = kernelKeepOffered()
    val request = remember(opened?.attachmentId, hub, offered, state.messages, state.isEndToEnd) {
        opened?.attachmentId?.takeIf { offered && it.isNotEmpty() }
            ?.let { state.messages.openedDocumentKernelKeepRequest(it, hub, state.isEndToEnd, System.currentTimeMillis()) }
    } ?: return null
    return { onLeave(); keeping.keep(listOf(request)) }
}
