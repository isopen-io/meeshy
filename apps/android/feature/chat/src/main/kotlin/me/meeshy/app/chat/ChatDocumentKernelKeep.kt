package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.app.chat.fileviewer.FileViewerRequest
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered

/**
 * Le geste « Ajouter au Kernel » de la fiche du document ouvert (#24616) : la fiche se referme, puis la garde prend la
 * suite. Relu à chaque état du fil : un message retiré ou échu pendant la lecture emporte le verbe avec lui. [hub] : le
 * document vient du hub, dont le fil n'a peut-être pas chargé le message ; [gone] : les messages retirés en direct.
 */
@Composable
internal fun rememberDocumentKernelKeep(
    opened: FileViewerRequest?,
    state: ChatUiState,
    hub: HubDocument? = null,
    gone: StateFlow<Set<String>> = NOTHING_GONE,
    onLeave: () -> Unit,
): (() -> Unit)? {
    val keeping = LocalKernelKeep.current
    val offered = kernelKeepOffered()
    val removed by gone.collectAsState()
    val request = remember(opened?.attachmentId, hub, offered, state.messages, state.isEndToEnd, gone, removed) {
        opened?.attachmentId?.takeIf { offered && it.isNotEmpty() }
            ?.let { state.messages.openedDocumentKernelKeepRequest(it, hub, state.isEndToEnd, System.currentTimeMillis(), gone) }
    } ?: return null
    return { onLeave(); keeping.keep(listOf(request)) }
}
