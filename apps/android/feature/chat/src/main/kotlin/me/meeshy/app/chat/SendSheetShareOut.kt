package me.meeshy.app.chat

import me.meeshy.sdk.model.MessageMenuEntries
import me.meeshy.sdk.model.share.ShareAction
import me.meeshy.ui.component.bubble.BubbleContent

/**
 * **Ce que le « Partager » de la feuille d'envoi emporte hors de Meeshy** (#25206, #25346, miroir de
 * `MessageExitTransport.sendSheetShareOut`, iOS). La loi est celle du menu ([MessageMenuEntries.shareTarget]) : ce qu'elle
 * retient n'a pas de porte.
 */
internal sealed interface SendSheetShareOut {

    /** Les mots que la bulle affiche, Prisme compris. */
    data class Text(val text: String) : SendSheetShareOut

    /** Le fichier d'une pièce, suivi de la légende affichée ; une pièce CHOISIE part sans le texte de son message. */
    data class File(val messageId: String, val attachmentId: String, val name: String?, val caption: String?) : SendSheetShareOut
}

/**
 * Le partage de CETTE feuille : un message, sa pièce choisie, ou les textes de plusieurs messages dans l'ordre du fil. `null`
 * — donc aucun « Partager » — pour un contenu retenu, un message que le fil ne tient pas, ou une feuille qui a refusé.
 */
internal fun ForwardUiState.shareOut(
    messages: List<BubbleContent>,
    conversationIsEndToEnd: Boolean,
    nowMillis: Long,
): SendSheetShareOut? {
    if (refusal != null) return null
    val sources = (listOf(sourceMessageId) + additionalSourceMessageIds).mapNotNull { id -> messages.firstOrNull { it.messageId == id } }
    if (additionalSourceMessageIds.isEmpty()) return sources.singleOrNull()?.shareOut(pieceAttachmentId, conversationIsEndToEnd, nowMillis)
    if (plan?.offers(ShareAction.SHARE_OUT) != true) return null
    val words = sources.mapNotNull { source -> source.text.takeIf { source.letsItsWordsOut(conversationIsEndToEnd, nowMillis) } }
    return words.takeIf { it.isNotEmpty() }?.let { SendSheetShareOut.Text(it.joinToString("\n")) }
}

/** Ce qu'UN message laisse sortir ; [pieceAttachmentId] désigne la pièce choisie, qui ne cède jamais sa place à un texte. */
internal fun BubbleContent.shareOut(pieceAttachmentId: String?, conversationIsEndToEnd: Boolean, nowMillis: Long): SendSheetShareOut? {
    val subject = pieceAttachmentId?.let(::onlyPiece) ?: this
    val caption = text.takeIf { pieceAttachmentId == null && it.isNotBlank() }
    return when (MessageMenuEntries.shareTarget(subject.shareFacts(conversationIsEndToEnd, nowMillis))) {
        MessageMenuEntries.ShareTarget.TEXT -> caption?.let(SendSheetShareOut::Text)
        MessageMenuEntries.ShareTarget.PIECE -> subject.sharedPieceId?.let { id ->
            SendSheetShareOut.File(messageId, id, name = files.firstOrNull { it.attachmentId == id }?.name, caption = caption)
        }
        null -> null
    }
}

/** Les pièces de la bulle que « Partager » saurait emporter seules : le menu de la pièce lit la loi de la feuille qu'il ouvre. */
internal fun BubbleContent.piecesThatLeave(conversationIsEndToEnd: Boolean, nowMillis: Long): Set<String> =
    (images.map { it.attachmentId } + files.map { it.attachmentId } + audios.map { it.attachmentId })
        .filterTo(mutableSetOf()) { shareOut(it, conversationIsEndToEnd, nowMillis) != null }

internal fun ChatUiState.piecesThatLeave(messageId: String): Set<String> =
    messages.firstOrNull { it.messageId == messageId }?.piecesThatLeave(isEndToEnd, System.currentTimeMillis()).orEmpty()

/** La seule pièce de la bulle, sinon son premier fichier ou sa première vidéo : ce que « Partager » a toujours désigné. */
private val BubbleContent.sharedPieceId: String? get() = onlyPieceId ?: files.firstOrNull()?.attachmentId

private fun BubbleContent.letsItsWordsOut(conversationIsEndToEnd: Boolean, nowMillis: Long): Boolean {
    val words = shareFacts(conversationIsEndToEnd, nowMillis).copy(pieces = emptyList())
    return MessageMenuEntries.shareTarget(words) == MessageMenuEntries.ShareTarget.TEXT
}

private fun BubbleContent.shareFacts(conversationIsEndToEnd: Boolean, nowMillis: Long): MessageMenuEntries.Facts =
    menuEntryFacts(hasThread = false, conversationIsEndToEnd = conversationIsEndToEnd, nowMillis = nowMillis)
