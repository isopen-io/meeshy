package me.meeshy.app.chat

import me.meeshy.core.kernel.vault.KernelPickEvent

/**
 * Les pièces du Kernel qui arrivent dans la zone d'envoi (#24444, iOS `ConversationComposerState+KernelArrivals`) : choisir
 * n'attend aucune confirmation. La pièce s'annonce, puis son contenu entre en mémoire ; une lecture arrêtée la retire.
 */
internal fun ComposerTrayController.receive(event: KernelPickEvent) {
    when (event) {
        is KernelPickEvent.Started -> beginHeld(event.id, event.name, event.mimeType, event.thumbnail)
        is KernelPickEvent.Progressed -> progressed(event.id, event.fraction.toFloat())
        is KernelPickEvent.Delivered -> completeHeld(event.id, event.data)
        is KernelPickEvent.Failed -> remove(event.id)
    }
}
