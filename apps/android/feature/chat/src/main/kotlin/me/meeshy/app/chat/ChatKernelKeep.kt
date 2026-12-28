package me.meeshy.app.chat

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.app.chat.piece.PiecePage
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.KeepProvenance
import me.meeshy.sdk.model.MessageMenuEntries
import me.meeshy.sdk.model.piece.MessagePieceTarget
import me.meeshy.sdk.model.piece.PieceClearAddress
import me.meeshy.ui.component.bubble.BubbleAudio
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFile
import me.meeshy.ui.component.bubble.BubbleImage

/**
 * « Ajouter au Kernel » de la SEULE pièce d'une bulle (#24445, G1 et G8, miroir de `MessageExitTransport.keepInKernel`,
 * iOS) : son adresse EN CLAIR sur le réseau et ce que la bulle en sait. `null` — donc aucun verbe — pour plusieurs pièces,
 * une pièce scellée, protégée ou encore sur l'appareil : la garde ne lit que ce que le lecteur voit déjà. Une pièce
 * CHIFFRÉE n'a pas d'adresse en clair, sauf OUVERTE sur cet appareil (#24618), et c'est [PieceClearAddress] qui le dit,
 * pour la bulle comme pour l'aperçu.
 */
internal fun BubbleContent.onlyKernelKeepRequest(conversationIsEndToEnd: Boolean): KernelKeepRequest? {
    if (menuPieces.size != 1 || isDeleted) return null
    val openedHere = isEndToEndOpened && PieceClearAddress.isOpenedHere(exitOffer)
    if (!openedHere && !PieceClearAddress.isReadable(exitOffer, isEndToEndSealed || isEndToEndOpened, conversationIsEndToEnd)) return null
    val request = images.singleOrNull()?.let(::imageRequest)
        ?: files.singleOrNull()?.let(::fileRequest)
        ?: audios.singleOrNull()?.let(::audioRequest)
    return request?.takeIf { clearAddress(it.url, openedHere) != null }?.from(KeepProvenance.of(senderName, createdAtIso))
}

/**
 * « Ajouter au Kernel » de la feuille « Envoyer » (#26192, miroir d'iOS) : la pièce choisie seule, sinon la seule pièce du
 * message, sous la loi ENTIÈRE du menu ([MessageMenuEntries.offers]) — vue unique, flou et flamme du message compris, que
 * l'adresse d'une pièce ne dit pas. `null` — donc aucun verbe — pour plusieurs messages.
 */
internal fun ForwardUiState.kernelKeepRequest(
    messages: List<BubbleContent>,
    conversationIsEndToEnd: Boolean,
    nowMillis: Long,
): KernelKeepRequest? {
    if (refusal != null || additionalSourceMessageIds.isNotEmpty()) return null
    val source = messages.firstOrNull { it.messageId == sourceMessageId } ?: return null
    return (pieceAttachmentId?.let(source::onlyPiece) ?: source).menuKernelKeepRequest(conversationIsEndToEnd, nowMillis)
}

/**
 * « Ajouter au Kernel » d'un document montré par sa visionneuse (#24616, G2) : la pièce [attachmentId] de son porteur, sous
 * la loi ENTIÈRE du menu. `null` — donc aucun verbe — pour une pièce protégée, ou dont le fil ne tient pas le porteur.
 */
internal fun List<BubbleContent>.documentKernelKeepRequest(
    attachmentId: String,
    conversationIsEndToEnd: Boolean,
    nowMillis: Long,
): KernelKeepRequest? = firstOrNull { bubble -> bubble.files.any { it.attachmentId == attachmentId } }
    ?.onlyPiece(attachmentId)
    ?.menuKernelKeepRequest(conversationIsEndToEnd, nowMillis)

/** Rien de retiré : hors d'un fil, ou avant que le direct ne dise quoi que ce soit. */
internal val NOTHING_GONE: StateFlow<Set<String>> = MutableStateFlow(emptySet())

/**
 * Une pièce ouverte depuis « Médias, liens et documents » vient d'un message que le fil n'a peut-être pas chargé : seul
 * [gone] dit qu'il a été retiré depuis. Le verbe part alors, et une garde qui lisait la pièce à ce moment ne la garde pas.
 */
internal fun KernelKeepRequest.unlessGone(messageId: String, gone: StateFlow<Set<String>>): KernelKeepRequest? =
    if (messageId in gone.value) null else permittedWhile { messageId !in gone.value }

/** Un document ouvert depuis le hub « Médias, liens et documents » : son porteur, et l'adresse que le hub en a résolue. */
internal class HubDocument(val carrier: ApiMessage, val url: String?)

/**
 * [documentKernelKeepRequest], hub compris (#24616) : un porteur que le fil n'a pas chargé se juge sur lui-même, par la loi
 * des pleins écrans ([fullscreenKernelKeepRequest]), tant qu'il n'est pas retiré ([unlessGone]) ; dès que le fil le tient,
 * c'est le fil qui répond, même pour refuser.
 */
internal fun List<BubbleContent>.openedDocumentKernelKeepRequest(
    attachmentId: String,
    hub: HubDocument?,
    conversationIsEndToEnd: Boolean,
    nowMillis: Long,
    gone: StateFlow<Set<String>> = NOTHING_GONE,
): KernelKeepRequest? {
    if (hub == null || any { it.messageId == hub.carrier.id }) return documentKernelKeepRequest(attachmentId, conversationIsEndToEnd, nowMillis)
    return hub.carrier.fullscreenKernelKeepRequest(attachmentId, hub.url, conversationIsEndToEnd)?.unlessGone(hub.carrier.id, gone)
}

private fun BubbleContent.menuKernelKeepRequest(conversationIsEndToEnd: Boolean, nowMillis: Long): KernelKeepRequest? {
    val facts = menuEntryFacts(hasThread = false, conversationIsEndToEnd, nowMillis, offersKernel = true)
    if (MessageMenuEntries.Entry.KEEP_IN_KERNEL !in MessageMenuEntries.offers(facts)) return null
    return onlyKernelKeepRequest(conversationIsEndToEnd)
}

/** La bulle réduite à la pièce [attachmentId] : ce que le Kernel garde et ce que « Partager » emporte d'une pièce choisie. */
internal fun BubbleContent.onlyPiece(attachmentId: String): BubbleContent = copy(
    images = images.filter { it.attachmentId == attachmentId },
    files = files.filter { it.attachmentId == attachmentId },
    audios = audios.filter { it.attachmentId == attachmentId },
)

/**
 * La requête d'une page de l'aperçu d'une pièce, telle que la page la sait ; `null` pour une page protégée, sans adresse
 * en clair ou qui ne montre que sa vignette ([PiecePage.showsOriginal]). L'aperçu la remet derrière [PieceClearAddress]
 * (`PieceOverlayModel.kernelKeepRequest`) : jamais lue seule.
 */
internal val PiecePage.kernelKeepRequest: KernelKeepRequest?
    get() {
        if (isProtected || !showsOriginal) return null
        val address = url?.takeIf(KernelKeepAddress::isFetchable) ?: return null
        val kind = mimeType ?: if (isVideo) VIDEO_KIND else IMAGE_KIND
        return KernelKeepRequest(address, KernelKeepSource.CONVERSATION, name = name, mimeType = kind, piece = attachmentId)
    }

/**
 * « Ajouter au Kernel » d'une pièce montrée en PLEIN ÉCRAN (photo, vidéo, son — relecture de la PR #24615) : la pièce
 * [attachmentId] de ce message, par l'adresse que le plein écran charge ([url]). Les mêmes lois que le menu et l'aperçu :
 * [PieceClearAddress] pour le clair, [MessagePieceTarget.isProtected] pour la vue unique, le flou, la flamme et le scellé.
 * `null` — donc aucun verbe — pour une pièce inconnue du porteur, ou une adresse de l'appareil qui n'est pas celle d'une
 * pièce chiffrée ouverte ici ([PieceClearAddress.isOpenedHere]).
 */
internal fun ApiMessage.fullscreenKernelKeepRequest(
    attachmentId: String,
    url: String?,
    conversationIsEndToEnd: Boolean,
): KernelKeepRequest? {
    val piece = attachments.firstOrNull { it.id == attachmentId } ?: return null
    val openedHere = PieceClearAddress.isOpenedHere(piece, this)
    if (!openedHere && (!PieceClearAddress.isReadable(this, conversationIsEndToEnd) || MessagePieceTarget.isProtected(piece, this))) return null
    val address = url?.let { clearAddress(it, openedHere) } ?: return null
    return KernelKeepRequest(
        address,
        KernelKeepSource.CONVERSATION,
        name = (piece.originalName ?: piece.fileName)?.takeIf { it.isNotBlank() },
        mimeType = piece.mimeType?.takeIf { it.isNotBlank() },
        width = piece.width,
        height = piece.height,
        durationMs = piece.duration?.takeIf { it > 0 }?.toLong(),
        provenance = kernelProvenance,
        piece = piece.id,
    )
}

/** De qui vient le message, et de quand (#24654) : ce que le bulletin de garde dit sous le nom de la pièce. */
internal val ApiMessage.kernelProvenance: KeepProvenance? get() = KeepProvenance.of(sender?.name, createdAt)

/** Une pièce ouverte ici se lit au fournisseur privé de Meeshy ; toute autre, sur le réseau. Jamais l'une pour l'autre. */
private fun clearAddress(url: String, openedHere: Boolean): String? =
    url.takeIf { if (openedHere) KernelKeepAddress.isOpenedPiece(it) else KernelKeepAddress.isFetchable(it) }

private fun imageRequest(image: BubbleImage): KernelKeepRequest? {
    if (image.isProtected || image.isBlurred || image.isViewOnce) return null
    return KernelKeepRequest(
        image.url, KernelKeepSource.CONVERSATION, mimeType = IMAGE_KIND, width = image.width, height = image.height, piece = image.attachmentId,
    )
}

private fun fileRequest(file: BubbleFile): KernelKeepRequest? {
    if (file.isSealed || file.isProtected || file.isContactCard) return null
    val url = file.url ?: return null
    val kind = file.mimeType ?: if (file.isVideo) VIDEO_KIND else null
    return KernelKeepRequest(
        url, KernelKeepSource.CONVERSATION, name = file.name, mimeType = kind, width = file.width, height = file.height, piece = file.attachmentId,
    )
}

/** Un son se garde par sa voix d'ORIGINE, jamais par la piste traduite que la bulle joue. */
private fun audioRequest(audio: BubbleAudio): KernelKeepRequest? {
    if (audio.isProtected) return null
    val url = audio.originalUrl ?: audio.url ?: return null
    return KernelKeepRequest(
        url, KernelKeepSource.CONVERSATION, name = audio.fileName, mimeType = AUDIO_KIND,
        durationMs = audio.durationSeconds?.let { it * MILLIS_PER_SECOND }, piece = audio.attachmentId,
    )
}

private const val IMAGE_KIND = "image/*"
private const val VIDEO_KIND = "video/*"
internal const val AUDIO_KIND = "audio/*"
private const val MILLIS_PER_SECOND = 1000L
