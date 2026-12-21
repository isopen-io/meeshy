package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ComposerClosure
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer
import me.meeshy.sdk.model.media.MediaPresentation
import me.meeshy.ui.component.viewer.ImageViewerActions

/**
 * **Les actions du plein écran image, branchées sur la conversation** (#21926, iOS `ConversationView+MediaGallery`) : une
 * page de la galerie nomme son message et sa pièce ([GalleryPage.messageId], [GalleryPage.attachmentId]) ; l'offre est la
 * loi de la pièce, celle du vocal ([AudioFullscreenOffer.of] : protégée, chiffrée, sans porteur accusé ⇒ rien), jugée sur
 * le porteur de la fenêtre ([carrierOf]).
 *
 * Réagir bascule la réaction de la PIÈCE ([onPieceReact], optimiste), Répondre cite le message porteur au composeur
 * ([startReply]), Transférer ouvre la feuille de la pièce ([openForwardPiece], qui garde sa carte de refus), Imager
 * l'atelier de la conversation sur le porteur ([openCard]) ; sans atelier, pas d'Imager. Chaque geste rejuge l'offre.
 */
internal class ChatGalleryActions(
    private val gallery: ConversationGallery,
    private val carrierOf: (messageId: String) -> ApiMessage?,
    private val state: ChatUiState,
    private val clearance: ConversationClearance,
    private val closure: ComposerClosure?,
    private val onPieceReact: (messageId: String, attachmentId: String, emoji: String) -> Unit,
    private val startReply: (messageId: String) -> Unit,
    private val openForwardPiece: (messageId: String, attachmentId: String) -> Unit,
    private val openCard: ((messageId: String) -> Unit)?,
) : ImageViewerActions {

    private class Target(val messageId: String, val attachmentId: String, val carrier: ApiMessage?)

    private fun target(page: Int): Target? {
        val shown = gallery.pages.getOrNull(page) ?: return null
        val messageId = shown.messageId ?: return null
        val attachmentId = shown.attachmentId ?: return null
        return Target(messageId, attachmentId, carrierOf(messageId))
    }

    override fun offer(page: Int): AudioFullscreenOffer {
        val target = target(page) ?: return AudioFullscreenOffer.None
        val law = AudioFullscreenOffer.of(
            carrier = target.carrier,
            pieceId = target.attachmentId,
            inWindow = target.carrier != null,
            conversationIsEncrypted = state.isEndToEnd,
            clearance = clearance,
        )
        return law.copy(
            reply = law.reply && state.viewerMayWrite && closure == null,
            compose = false,
            imager = law.imager && openCard != null,
        )
    }

    override fun quickReactions(): List<String> = state.quickReactions

    override fun ownReactions(page: Int): Set<String> {
        val target = target(page) ?: return emptySet()
        return target.carrier?.attachments?.firstOrNull { it.id == target.attachmentId }?.currentUserReactions.orEmpty().toSet()
    }

    override fun react(page: Int, emoji: String) {
        val target = target(page) ?: return
        if (offer(page).react) onPieceReact(target.messageId, target.attachmentId, emoji)
    }

    override fun reply(page: Int) {
        val target = target(page) ?: return
        if (offer(page).reply) startReply(target.messageId)
    }

    override fun forward(page: Int) {
        val target = target(page) ?: return
        if (offer(page).forward) openForwardPiece(target.messageId, target.attachmentId)
    }

    override fun imager(page: Int) {
        val target = target(page) ?: return
        if (offer(page).imager) openCard?.invoke(target.messageId)
    }

    /** #24445 — la pièce de la page, par l'adresse que la visionneuse charge, sous la loi du menu et de l'aperçu. */
    override fun kernelKeepRequest(page: Int): KernelKeepRequest? {
        val target = target(page) ?: return null
        val carrier = target.carrier ?: return null
        return carrier.fullscreenKernelKeepRequest(target.attachmentId, gallery.pages.getOrNull(page)?.url, state.isEndToEnd)
    }
}

/** Le port de la galerie pour l'écran de conversation ; refait seulement quand ce que l'offre lit change. */
@Composable
internal fun rememberChatGalleryActions(
    gallery: ConversationGallery,
    actions: ChatHostActions,
    state: ChatUiState,
    clearance: ConversationClearance,
    closure: ComposerClosure?,
    openCard: ((messageId: String) -> Unit)?,
): ImageViewerActions = remember(
    gallery, state.messages, state.quickReactions, state.isEndToEnd, state.viewerMayWrite, clearance, closure, openCard,
) {
    ChatGalleryActions(
        gallery = gallery,
        carrierOf = actions.galleryCarrierOf,
        state = state,
        clearance = clearance,
        closure = closure,
        onPieceReact = actions.onPieceReact,
        startReply = actions.startReply,
        openForwardPiece = actions.openForwardPiece,
        openCard = openCard,
    )
}

/**
 * Les actions du plein écran d'une VIDÉO du fil (#22125, iOS : la page vidéo de `ConversationMediaGalleryView` porte la
 * même colonne que la photo) : la galerie d'une seule page, la pièce ouverte. Sans message ni pièce nommés, aucune colonne.
 */
@Composable
internal fun rememberVideoPieceActions(presented: MediaPresentation.Video, host: ChatHostContext): ImageViewerActions? {
    val messageId = presented.messageId ?: return null
    val attachmentId = presented.attachmentId ?: return null
    val gallery = remember(presented.url, messageId, attachmentId) {
        ConversationGallery.ofPiece(url = presented.url, messageId = messageId, attachmentId = attachmentId)
    }
    return rememberChatGalleryActions(
        gallery = gallery,
        actions = host.actions,
        state = host.state,
        clearance = LocalChatSignalClearance.current,
        closure = host.composerClosure,
        openCard = host.sheets.openExportCard,
    )
}
