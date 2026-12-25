package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.ui.component.kernel.LocalKernelKeep

/**
 * Le message [messageId] se garde-t-il ENTIER au Kernel (#26055) ? Seulement si ce serveur garde des messages
 * ([KernelKeeping.servesKept]) et si le fil le juge gardable. Relu à chaque état du fil : un message retiré pendant que le
 * menu est ouvert emporte le verbe avec lui.
 */
@Composable
internal fun keepsWholeMessage(messageId: String?, kernelOffered: Boolean, state: ChatUiState): Boolean {
    val thread = LocalChatKernelKeep.current
    val servesKept by LocalKernelKeep.current.servesKept.collectAsState()
    return remember(messageId, thread, kernelOffered, servesKept, state.messages) {
        messageId != null && kernelOffered && servesKept && thread?.source(messageId) != null
    }
}

/**
 * « Ajouter au Kernel » depuis le menu ou la feuille « Envoyer » : le message entier ([whole]), sinon sa pièce seule
 * (miroir de `MessageExitTransport.keepInKernel`, iOS). Le message se fige au geste.
 */
internal fun KernelKeeping.keepMessage(whole: KernelKeptSource?, piece: KernelKeepRequest?) {
    if (whole != null) keep(whole) else piece?.let { keep(listOf(it)) }
}

/** Le message que la feuille « Envoyer » garderait entier (#26192) : le seul qu'on envoie, sans pièce choisie. */
internal val ForwardUiState.wholeMessageId: String?
    get() = sourceMessageId.takeIf { refusal == null && pieceAttachmentId == null && additionalSourceMessageIds.isEmpty() }
