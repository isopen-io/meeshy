package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction
import me.meeshy.sdk.model.fullscreen.MediaGalleryActions
import org.junit.Test

class ChatGalleryActionsTest {

    private class Gestures {
        val reactions = mutableListOf<Triple<String, String, String>>()
        val replies = mutableListOf<String>()
        val forwards = mutableListOf<Pair<String, String>>()
        val cards = mutableListOf<String>()
    }

    private fun photo(id: String, reactions: List<String>? = null, isViewOnce: Boolean? = null) = ApiMessageAttachment(
        id = id,
        mimeType = "image/jpeg",
        fileUrl = "https://cdn.meeshy.me/$id.jpg",
        currentUserReactions = reactions,
        isViewOnce = isViewOnce,
    )

    private fun carrier(id: String, vararg pieces: ApiMessageAttachment) = ApiMessage(
        id = id,
        conversationId = "c1",
        senderId = "peer",
        messageType = "image",
        content = "Trois images",
        attachments = pieces.toList(),
    )

    private val gallery = ConversationGallery(
        pages = listOf(
            GalleryPage(url = "https://cdn.meeshy.me/p1.jpg", messageId = "m1", attachmentId = "p1"),
            GalleryPage(url = "https://cdn.meeshy.me/p2.jpg", messageId = "m2", attachmentId = "p2"),
            GalleryPage(url = "file://local.jpg"),
        ),
        startIndex = 0,
    )

    private fun port(
        messages: Map<String, ApiMessage>,
        gestures: Gestures = Gestures(),
        clearance: ConversationClearance = ConversationClearance.CLEAR,
        state: ChatUiState = ChatUiState(conversationId = "c1"),
        imaging: Boolean = true,
    ) = ChatGalleryActions(
        gallery = gallery,
        carrierOf = { messages[it] },
        state = state,
        clearance = clearance,
        closure = null,
        onPieceReact = { m, a, e -> gestures.reactions += Triple(m, a, e) },
        startReply = { gestures.replies += it },
        openForwardPiece = { m, a -> gestures.forwards += m to a },
        openCard = if (imaging) { id: String -> gestures.cards += id } else null,
    )

    private val clear = mapOf("m1" to carrier("m1", photo("p1", reactions = listOf("❤️"))), "m2" to carrier("m2", photo("p2")))

    @Test
    fun `une page de conversation claire offre Reagir, Repondre, Transferer et Imager`() {
        val actions = MediaGalleryActions.rail(port(clear).offer(0), canSave = true)

        assertThat(actions).containsExactly(
            MediaGalleryAction.REACT, MediaGalleryAction.REPLY, MediaGalleryAction.SAVE,
            MediaGalleryAction.FORWARD, MediaGalleryAction.IMAGER,
        ).inOrder()
    }

    @Test
    fun `reagir pose la reaction sur la piece de la page, jamais sur sa voisine`() {
        val gestures = Gestures()
        port(clear, gestures).react(1, "👍")

        assertThat(gestures.reactions).containsExactly(Triple("m2", "p2", "👍"))
    }

    @Test
    fun `mes reactions deja posees sont celles de la piece`() {
        assertThat(port(clear).ownReactions(0)).containsExactly("❤️")
        assertThat(port(clear).ownReactions(1)).isEmpty()
    }

    @Test
    fun `repondre cite le message porteur de la page`() {
        val gestures = Gestures()
        port(clear, gestures).reply(1)

        assertThat(gestures.replies).containsExactly("m2")
    }

    @Test
    fun `transferer ouvre la feuille de la piece et imager l'atelier du porteur`() {
        val gestures = Gestures()
        val port = port(clear, gestures)
        port.forward(0)
        port.imager(1)

        assertThat(gestures.forwards).containsExactly("m1" to "p1")
        assertThat(gestures.cards).containsExactly("m2")
    }

    @Test
    fun `une page sans porteur connu n'offre rien et ne fait rien`() {
        val gestures = Gestures()
        val port = port(clear, gestures)
        port.react(2, "👍")
        port.reply(2)
        port.forward(2)
        port.imager(2)

        assertThat(port.offer(2).isEmpty).isTrue()
        assertThat(gestures.reactions + gestures.replies + gestures.forwards + gestures.cards).isEmpty()
    }

    @Test
    fun `une piece a vue unique ne recoit ni reaction ni reponse`() {
        val gestures = Gestures()
        val port = port(mapOf("m1" to carrier("m1", photo("p1", isViewOnce = true))), gestures)
        port.react(0, "👍")
        port.reply(0)

        assertThat(port.offer(0).isEmpty).isTrue()
        assertThat(gestures.reactions + gestures.replies).isEmpty()
    }

    @Test
    fun `une conversation chiffree de bout en bout n'offre aucune action`() {
        assertThat(port(clear, clearance = ConversationClearance.END_TO_END).offer(0).isEmpty).isTrue()
    }

    @Test
    fun `sans atelier, pas d'Imager`() {
        assertThat(port(clear, imaging = false).offer(0).imager).isFalse()
    }

    @Test
    fun `la video plein ecran porte les actions de la photo, sur sa propre piece`() {
        val video = ApiMessageAttachment(id = "v1", mimeType = "video/mp4", fileUrl = "https://cdn.meeshy.me/v1.mp4")
        val gestures = Gestures()
        val port = ChatGalleryActions(
            gallery = ConversationGallery.ofPiece(url = "https://cdn.meeshy.me/v1.mp4", messageId = "m3", attachmentId = "v1"),
            carrierOf = { mapOf("m3" to carrier("m3", video))[it] },
            state = ChatUiState(conversationId = "c1"),
            clearance = ConversationClearance.CLEAR,
            closure = null,
            onPieceReact = { m, a, e -> gestures.reactions += Triple(m, a, e) },
            startReply = { gestures.replies += it },
            openForwardPiece = { m, a -> gestures.forwards += m to a },
            openCard = null,
        )

        assertThat(MediaGalleryActions.rail(port.offer(0), canSave = false))
            .containsExactly(MediaGalleryAction.REACT, MediaGalleryAction.REPLY, MediaGalleryAction.FORWARD).inOrder()
        port.react(0, "🔥")
        port.forward(0)
        assertThat(gestures.reactions).containsExactly(Triple("m3", "v1", "🔥"))
        assertThat(gestures.forwards).containsExactly("m3" to "v1")
    }

    @Test
    fun `#24445 la page claire se garde au Kernel par l'adresse qu'elle charge, sous le nom et le type de sa piece`() {
        val named = mapOf("m1" to carrier("m1", photo("p1").copy(originalName = "plage.jpg", width = 1200, height = 800)))

        val request = checkNotNull(port(named).kernelKeepRequest(0))

        assertThat(request.url).isEqualTo("https://cdn.meeshy.me/p1.jpg")
        assertThat(request.source).isEqualTo(KernelKeepSource.CONVERSATION)
        assertThat(request.name).isEqualTo("plage.jpg")
        assertThat(request.mimeType).isEqualTo("image/jpeg")
        assertThat(request.width).isEqualTo(1200)
    }

    @Test
    fun `#24445 une page sans porteur, sur l'appareil, protegee ou chiffree n'a rien a garder`() {
        assertThat(port(clear).kernelKeepRequest(2)).isNull()
        assertThat(port(emptyMap()).kernelKeepRequest(0)).isNull()
        assertThat(port(mapOf("m1" to carrier("m1", photo("p1", isViewOnce = true)))).kernelKeepRequest(0)).isNull()
        assertThat(port(mapOf("m1" to carrier("m1", photo("p1")).copy(isEncrypted = true, encryptionMode = "server"))).kernelKeepRequest(0))
            .isNull()
        assertThat(port(clear, state = ChatUiState(conversationId = "c1", encryptionMode = "e2ee")).kernelKeepRequest(0)).isNull()
    }

    @Test
    fun `#24618 une photo chiffree ouverte ici se garde par son adresse locale, parmi les autres de son message`() {
        val address = "content://me.meeshy.app.e2ee-pieces/2"
        val opened = { id: String -> photo(id).copy(fileUrl = "content://me.meeshy.app.e2ee-pieces/$id", openedOnDevice = true) }
        val message = carrier("m1", opened("p1"), opened("p2"))
        fun port(url: String, carrier: ApiMessage = message) = ChatGalleryActions(
            gallery = ConversationGallery.ofPiece(url = url, messageId = "m1", attachmentId = "p2"),
            carrierOf = { carrier },
            state = ChatUiState(conversationId = "c1", encryptionMode = "e2ee"),
            clearance = ConversationClearance.END_TO_END,
            closure = null,
            onPieceReact = { _, _, _ -> },
            startReply = {},
            openForwardPiece = { _, _ -> },
            openCard = null,
        )

        assertThat(port(address).kernelKeepRequest(0)?.url).isEqualTo(address)
        assertThat(port("https://cdn.meeshy.me/p2.jpg").kernelKeepRequest(0)).isNull()
        assertThat(port(address, message.copy(isViewOnce = true)).kernelKeepRequest(0)).isNull()
        assertThat(port(address, carrier("m1", photo("p2"))).kernelKeepRequest(0)).isNull()
        assertThat(port(address).offer(0).isEmpty).isTrue()
    }
}
