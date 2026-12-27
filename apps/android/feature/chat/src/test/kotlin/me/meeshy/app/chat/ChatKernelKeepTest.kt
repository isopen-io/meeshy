package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.chat.piece.PieceOverlayModel
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ContentExitLaw
import me.meeshy.sdk.model.MessageExitOffer
import me.meeshy.sdk.model.PinAction
import me.meeshy.sdk.model.piece.MessagePieceTarget
import me.meeshy.ui.component.bubble.BubbleAudio
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFile
import me.meeshy.ui.component.bubble.BubbleImage
import org.junit.Test

/**
 * #24445 — « Ajouter au Kernel » dans le menu d'un message (G1, G8) et dans l'aperçu d'une pièce : juste après
 * « Enregistrer », pour la seule pièce en clair d'un message, et seulement quand le Kernel est là pour garder.
 */
class ChatKernelKeepTest {

    private fun bubble(
        images: List<BubbleImage> = emptyList(),
        files: List<BubbleFile> = emptyList(),
        audios: List<BubbleAudio> = emptyList(),
        isViewOnce: Boolean = false,
        isDeleted: Boolean = false,
        isEndToEndSealed: Boolean = false,
        isEndToEndOpened: Boolean = false,
        exitOffer: MessageExitOffer = MessageExitOffer.Unrestricted,
    ) = BubbleContent(
        messageId = "665f1c2ab3e4d5f6a7b8c9d0",
        text = "",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = isDeleted,
        createdAtIso = null,
        images = images,
        files = files,
        audios = audios,
        isViewOnce = isViewOnce,
        isEndToEndSealed = isEndToEndSealed,
        isEndToEndOpened = isEndToEndOpened,
        exitOffer = exitOffer,
    )

    private val photo = BubbleImage(attachmentId = "a1", url = "https://gate.meeshy.me/f/a1.jpg", width = 800, height = 600)
    private val contract = BubbleFile(attachmentId = "a2", name = "contrat.pdf", url = "https://gate.meeshy.me/f/a2.pdf", mimeType = "application/pdf")
    private val voice = BubbleAudio(
        attachmentId = "a3", url = "https://gate.meeshy.me/f/a3-fr.mp3", originalUrl = "https://gate.meeshy.me/f/a3.m4a", durationSeconds = 12,
    )

    private fun menu(bubble: BubbleContent, offersKernel: Boolean, conversationIsEndToEnd: Boolean = false) =
        MessageActionMenu.actions(
            bubble.actionContext(
                canWrite = true,
                pinAction = PinAction.Pin,
                hostedEntries = MessageAction.entries.toSet(),
                conversationIsEndToEnd = conversationIsEndToEnd,
                offersKernel = offersKernel,
            ),
        )

    @Test
    fun `the menu of a single photo offers it right after Save when the Kernel is there`() {
        val actions = menu(bubble(images = listOf(photo)), offersKernel = true)

        assertThat(actions.indexOf(MessageAction.KeepInKernel)).isEqualTo(actions.indexOf(MessageAction.SaveMedia) + 1)
    }

    @Test
    fun `a document and a sound are kept too, without being saved to the gallery`() {
        assertThat(menu(bubble(files = listOf(contract)), offersKernel = true)).contains(MessageAction.KeepInKernel)
        assertThat(menu(bubble(audios = listOf(voice)), offersKernel = true)).contains(MessageAction.KeepInKernel)
    }

    @Test
    fun `without the Kernel, the verb does not exist`() {
        assertThat(menu(bubble(images = listOf(photo)), offersKernel = false)).doesNotContain(MessageAction.KeepInKernel)
    }

    @Test
    fun `a protected, sealed, removed or multiple piece offers nothing to keep`() {
        val withheld = listOf(
            bubble(images = listOf(photo.copy(isBlurred = true))),
            bubble(images = listOf(photo.copy(isViewOnce = true))),
            bubble(images = listOf(photo.copy(isProtected = true))),
            bubble(images = listOf(photo), isViewOnce = true),
            bubble(files = listOf(contract.copy(isSealed = true, url = null))),
            bubble(images = listOf(photo), isEndToEndSealed = true),
            bubble(images = listOf(photo), isDeleted = true),
            bubble(images = listOf(photo, photo.copy(attachmentId = "a9"))),
            bubble(images = listOf(photo.copy(url = "file:///data/user/0/me.meeshy.app/cache/a1.jpg"))),
        )
        withheld.forEach { assertThat(menu(it, offersKernel = true)).doesNotContain(MessageAction.KeepInKernel) }
    }

    @Test
    fun `a ciphered piece is never kept from the network, which serves only its ciphertext`() {
        val ciphered = listOf(
            bubble(images = listOf(photo), exitOffer = MessageExitOffer.Unrestricted.copy(isEncrypted = true)),
            bubble(files = listOf(contract), isEndToEndOpened = true),
        )
        ciphered.forEach {
            assertThat(it.onlyKernelKeepRequest(conversationIsEndToEnd = false)).isNull()
            assertThat(menu(it, offersKernel = true)).doesNotContain(MessageAction.KeepInKernel)
        }
        assertThat(bubble(audios = listOf(voice)).onlyKernelKeepRequest(conversationIsEndToEnd = true)).isNull()
        assertThat(menu(bubble(audios = listOf(voice)), offersKernel = true, conversationIsEndToEnd = true))
            .doesNotContain(MessageAction.KeepInKernel)
    }

    private val openedAddress = "content://me.meeshy.app.e2ee-pieces/ab12"
    private val openedOffer = MessageExitOffer.Unrestricted.copy(isEncrypted = true, holdsOpenedPiece = true)

    @Test
    fun `a ciphered piece this device opened is kept from its local address, in an end-to-end conversation too`() {
        val opened = bubble(images = listOf(photo.copy(url = openedAddress)), isEndToEndOpened = true, exitOffer = openedOffer)

        assertThat(opened.onlyKernelKeepRequest(conversationIsEndToEnd = true)?.url).isEqualTo(openedAddress)
        val actions = menu(opened, offersKernel = true, conversationIsEndToEnd = true)
        assertThat(actions).contains(MessageAction.KeepInKernel)
        assertThat(actions).doesNotContain(MessageAction.SaveMedia)
        assertThat(bubble(files = listOf(contract.copy(url = openedAddress)), isEndToEndOpened = true, exitOffer = openedOffer).shownDocument(true)?.url)
            .isEqualTo(openedAddress)
    }

    @Test
    fun `an address of the device is refused unless this device opened the piece`() {
        val claimed = bubble(images = listOf(photo.copy(url = openedAddress)))
        val elsewhere = bubble(images = listOf(photo.copy(url = "content://com.other/ab12")), isEndToEndOpened = true, exitOffer = openedOffer)
        val served = bubble(images = listOf(photo), isEndToEndOpened = true, exitOffer = openedOffer)

        assertThat(claimed.onlyKernelKeepRequest(conversationIsEndToEnd = false)).isNull()
        assertThat(claimed.copy(isEndToEndOpened = true).onlyKernelKeepRequest(conversationIsEndToEnd = true)).isNull()
        assertThat(elsewhere.onlyKernelKeepRequest(conversationIsEndToEnd = true)).isNull()
        assertThat(served.onlyKernelKeepRequest(conversationIsEndToEnd = true)).isNull()
    }

    @Test
    fun `an opened piece that disappears or blurs is not kept`() {
        val flame = MessageExitOffer(ContentExitLaw.of(ContentExitLaw.Subject(ephemeralDuration = 10.0)), holdsBlur = false, isEncrypted = true, holdsOpenedPiece = true)

        listOf(flame, openedOffer.copy(holdsBlur = true)).forEach { offer ->
            val opened = bubble(images = listOf(photo.copy(url = openedAddress)), isEndToEndOpened = true, exitOffer = offer)
            assertThat(opened.onlyKernelKeepRequest(conversationIsEndToEnd = true)).isNull()
        }
    }

    @Test
    fun `the request carries what the bubble knows of its only piece, from the conversation`() {
        val image = checkNotNull(bubble(images = listOf(photo)).onlyKernelKeepRequest(conversationIsEndToEnd = false))
        assertThat(image.url).isEqualTo(photo.url)
        assertThat(image.source).isEqualTo(KernelKeepSource.CONVERSATION)
        assertThat(image.mimeType).isEqualTo("image/*")
        assertThat(image.width).isEqualTo(800)

        val document = checkNotNull(bubble(files = listOf(contract)).onlyKernelKeepRequest(conversationIsEndToEnd = false))
        assertThat(document.name).isEqualTo("contrat.pdf")
        assertThat(document.mimeType).isEqualTo("application/pdf")
    }

    /** #25158 — la même pièce, demandée de la bulle puis de son plein écran, ne part pas deux fois. */
    @Test
    fun `every surface names the piece by its attachment, whatever address it reads`() {
        val pieces = listOf(bubble(images = listOf(photo)), bubble(files = listOf(contract)), bubble(audios = listOf(voice)))
            .map { it.onlyKernelKeepRequest(conversationIsEndToEnd = false)?.piece }
        assertThat(pieces).containsExactly("a1", "a2", "a3").inOrder()

        val message = ApiMessage(id = "m1", conversationId = "c1", senderId = "u", content = "", attachments = listOf(piece("a1")))
        assertThat(message.fullscreenKernelKeepRequest("a1", "https://cdn.meeshy.me/a1.jpg?sig=1", conversationIsEndToEnd = false)?.piece).isEqualTo("a1")
        assertThat(overlay(piece("a1")).kernelKeepRequest("a1")?.piece).isEqualTo("a1")
    }

    /** #26551 — chaque porte d'un message déclare d'où vient sa pièce : la feuille dit alors qu'elle part sans lui. */
    @Test
    fun `every surface of a message says its piece comes from a conversation`() {
        val message = ApiMessage(id = "m1", conversationId = "c1", senderId = "u", content = "", attachments = listOf(piece("a1")))
        val asked = listOf(bubble(images = listOf(photo)), bubble(files = listOf(contract)), bubble(audios = listOf(voice)))
            .map { it.onlyKernelKeepRequest(conversationIsEndToEnd = false) } + bubble(files = listOf(contract)).shownDocument() +
            message.fullscreenKernelKeepRequest("a1", "https://cdn.meeshy.me/a1.jpg", conversationIsEndToEnd = false) + overlay(piece("a1")).kernelKeepRequest("a1")

        assertThat(asked.map { it?.source }.toSet()).containsExactly(KernelKeepSource.CONVERSATION)
    }

    @Test
    fun `a sound is kept by its original voice, never by the translated track the bubble plays`() {
        val sound = checkNotNull(bubble(audios = listOf(voice)).onlyKernelKeepRequest(conversationIsEndToEnd = false))

        assertThat(sound.url).isEqualTo("https://gate.meeshy.me/f/a3.m4a")
        assertThat(sound.durationMs).isEqualTo(12_000L)
    }

    @Test
    fun `the verb stays among the first actions, next to Save`() {
        val tiers = MessageActionResolver.split(menu(bubble(images = listOf(photo)), offersKernel = true))

        assertThat(tiers.primary).contains(MessageAction.KeepInKernel)
    }

    private fun BubbleContent.shownDocument(conversationIsEndToEnd: Boolean = false) =
        listOf(this).documentKernelKeepRequest("a2", conversationIsEndToEnd, nowMillis = 0L)

    @Test
    fun `the viewer of a document keeps the piece it shows, among the others of its message`() {
        val request = checkNotNull(bubble(images = listOf(photo), files = listOf(contract)).shownDocument())

        assertThat(request.url).isEqualTo(contract.url)
        assertThat(request.name).isEqualTo("contrat.pdf")
    }

    @Test
    fun `the viewer of a protected document, or of one the thread does not hold, has no verb`() {
        val withheld = listOf(
            bubble(files = listOf(contract.copy(isProtected = true))),
            bubble(files = listOf(contract), isViewOnce = true),
            bubble(files = listOf(contract)).copy(isBlurred = true),
            bubble(files = listOf(contract), isDeleted = true),
            bubble(files = listOf(contract), isEndToEndSealed = true),
            bubble(files = listOf(contract), exitOffer = MessageExitOffer(ContentExitLaw.of(ContentExitLaw.Subject(ephemeralDuration = 10.0)), holdsBlur = false, isEncrypted = false)),
        )
        withheld.forEach { assertThat(it.shownDocument()).isNull() }
        assertThat(emptyList<BubbleContent>().documentKernelKeepRequest("a2", conversationIsEndToEnd = false, nowMillis = 0L)).isNull()
    }

    private fun piece(id: String, mime: String = "image/jpeg") =
        ApiMessageAttachment(id = id, mimeType = mime, fileUrl = "/full/$id", originalName = "$id.jpg", width = 400, height = 300)

    private fun overlay(vararg pieces: ApiMessageAttachment, message: (ApiMessage) -> ApiMessage = { it }) = checkNotNull(
        PieceOverlayModel.of(
            message(ApiMessage(id = "m1", conversationId = "c1", senderId = "u", content = "", attachments = pieces.toList())),
            pieces.first().id,
            canReply = true,
        ) { "https://cdn$it" },
    )

    @Test
    fun `the preview of a piece offers it after Save only when the Kernel is there`() {
        val model = overlay(piece("a"), piece("b"))

        val offered = model.actionsFor(0, kernelOffered = true)
        assertThat(offered.indexOf(MessagePieceTarget.Action.KEEP_IN_KERNEL)).isEqualTo(offered.indexOf(MessagePieceTarget.Action.SAVE) + 1)
        assertThat(model.actionsFor(0)).doesNotContain(MessagePieceTarget.Action.KEEP_IN_KERNEL)
    }

    /**
     * Relecture de la PR #24615 : le menu d'un message chiffré lisible par le serveur (`server`, `hybrid`) refusait le
     * verbe pendant que l'aperçu de sa pièce l'offrait. Une même pièce, une seule réponse : celle de [PieceClearAddress].
     */
    @Test
    fun `the preview of a piece of a ciphered message answers like its menu, even when the server reads it`() {
        listOf("server", "hybrid").forEach { mode ->
            val model = overlay(piece("a")) { it.copy(isEncrypted = true, encryptionMode = mode) }

            assertThat(model.actionsFor(0, kernelOffered = true)).doesNotContain(MessagePieceTarget.Action.KEEP_IN_KERNEL)
            assertThat(model.kernelKeepRequest("a")).isNull()
        }
        val bubbleOfThatMessage = bubble(images = listOf(photo), exitOffer = MessageExitOffer.Unrestricted.copy(isEncrypted = true))
        assertThat(menu(bubbleOfThatMessage, offersKernel = true)).doesNotContain(MessageAction.KeepInKernel)
    }

    @Test
    fun `the preview keeps only the page asked for, by its address in clear`() {
        val model = overlay(piece("a"), piece("b"))

        assertThat(model.kernelKeepRequest("b")?.url).isEqualTo("https://cdn/full/b")
        assertThat(model.kernelKeepRequest("unknown")).isNull()
    }

    /**
     * Relecture 2 de la PR #24615 : une pièce sans `fileUrl` montre sa vignette ; la garder rangerait la vignette sous le
     * nom et le type du média entier, avec le toast de succès. Seule l'adresse du FICHIER se garde.
     */
    @Test
    fun `a page that only shows its thumbnail has no verb, the thumbnail is never kept as the whole piece`() {
        val thumbOnly = ApiMessageAttachment(id = "t", mimeType = "image/jpeg", thumbnailUrl = "/thumb/t", originalName = "t.jpg")
        val model = overlay(thumbOnly, piece("b"))

        assertThat(model.pages[0].url).isEqualTo("https://cdn/thumb/t")
        assertThat(model.kernelKeepRequest("t")).isNull()
        assertThat(model.actionsFor(0, kernelOffered = true)).doesNotContain(MessagePieceTarget.Action.KEEP_IN_KERNEL)
        assertThat(model.kernelKeepRequest("b")?.url).isEqualTo("https://cdn/full/b")
    }

    @Test
    fun `the page shown is kept under its own name and type`() {
        val request = checkNotNull(overlay(piece("a"), piece("b", mime = "video/mp4")).pages[1].kernelKeepRequest)

        assertThat(request.url).isEqualTo("https://cdn/full/b")
        assertThat(request.name).isEqualTo("b.jpg")
        assertThat(request.mimeType).isEqualTo("video/mp4")
    }

    /** #26192 — la feuille « Envoyer » garde ce qu'elle envoie. */
    private fun sent(bubble: BubbleContent, piece: String? = null, others: List<String> = emptyList(), endToEnd: Boolean = false) =
        ForwardUiState(sourceMessageId = bubble.messageId, pieceAttachmentId = piece, additionalSourceMessageIds = others)
            .kernelKeepRequest(listOf(bubble), conversationIsEndToEnd = endToEnd, nowMillis = 0)

    @Test
    fun `the send sheet keeps the only piece of the message, photo, document or sound`() {
        assertThat(sent(bubble(images = listOf(photo)))?.url).isEqualTo(photo.url)
        assertThat(sent(bubble(files = listOf(contract)))?.url).isEqualTo(contract.url)
        assertThat(sent(bubble(audios = listOf(voice)))?.url).isEqualTo(voice.originalUrl)
    }

    @Test
    fun `the send sheet keeps the chosen piece alone, never its neighbour`() {
        val album = bubble(images = listOf(photo), files = listOf(contract))

        assertThat(sent(album, piece = "a2")?.name).isEqualTo("contrat.pdf")
        assertThat(sent(album, piece = "a1")?.url).isEqualTo(photo.url)
        assertThat(sent(album, piece = "elsewhere")).isNull()
        assertThat(sent(album)).isNull()
    }

    @Test
    fun `the send sheet offers nothing for a protected piece, a ciphered conversation, a selection or a message gone`() {
        assertThat(sent(bubble(images = listOf(photo.copy(isBlurred = true))), piece = "a1")).isNull()
        assertThat(sent(bubble(images = listOf(photo), isViewOnce = true))).isNull()
        assertThat(sent(bubble(images = listOf(photo), isViewOnce = true), piece = "a1")).isNull()
        assertThat(sent(bubble(images = listOf(photo), exitOffer = MessageExitOffer.Unrestricted.copy(holdsBlur = true)))).isNull()
        assertThat(sent(bubble(images = listOf(photo), exitOffer = MessageExitOffer.Unrestricted.copy(law = ContentExitLaw.timedFlame(30))))).isNull()
        assertThat(sent(bubble(images = listOf(photo)), endToEnd = true)).isNull()
        assertThat(sent(bubble(images = listOf(photo)), others = listOf("665f1c2ab3e4d5f6a7b8c9d1"))).isNull()
        assertThat(ForwardUiState(sourceMessageId = "gone").kernelKeepRequest(emptyList(), conversationIsEndToEnd = false, nowMillis = 0)).isNull()
    }
}
