package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleContentBuilder
import org.junit.Test

/** #26446 — le message ne déclare rien, sa pièce scellée si : la galerie et l'ouverture d'un fichier la respectent. */
class PieceProtectionOpeningTest {
    private val prefs = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun piece(id: String, mime: String) =
        ApiMessageAttachment(id = id, mimeType = mime, fileName = id, originalName = id, fileUrl = "content://test/$id")

    private fun bubble(id: String, vararg pieces: ApiMessageAttachment): BubbleContent = BubbleContentBuilder.build(
        ApiMessage(id = id, conversationId = "c1", senderId = "other", content = "", attachments = pieces.toList(), encryptionMode = "e2ee"),
        currentUserId = "me", preferences = prefs,
    )

    private val open = bubble("m1", piece("a", "image/jpeg"))

    @Test
    fun `une piece protegee n'entre pas dans la galerie ouverte depuis une autre photo`() {
        val once = bubble("m2", piece("b", "image/jpeg").copy(isViewOnce = true))
        val blurred = bubble("m3", piece("c", "image/jpeg").copy(isBlurred = true))

        val gallery = ConversationMediaGallery.of(listOf(open, once, blurred), "m1", 0)

        assertThat(gallery.pages.map { it.attachmentId }).containsExactly("a")
        assertThat(gallery.viewOnceMessageIds).isEmpty()
    }

    @Test
    fun `ouverte depuis sa bulle, une photo a vue unique est retenue et sa fermeture la consomme`() {
        val once = bubble("m2", piece("b", "image/jpeg").copy(isViewOnce = true))

        val gallery = ConversationMediaGallery.of(listOf(open, once), "m2", 0)

        assertThat(gallery.pages.last().isProtected).isTrue()
        assertThat(gallery.pages.last().shieldsCapture).isTrue()
        assertThat(gallery.viewOnceMessageIds).containsExactly("m2")
    }

    @Test
    fun `une photo floue ouverte depuis sa bulle ne consomme rien`() {
        val blurred = bubble("m3", piece("c", "image/jpeg").copy(isBlurred = true))

        assertThat(ConversationMediaGallery.of(listOf(blurred), "m3", 0).viewOnceMessageIds).isEmpty()
    }

    @Test
    fun `une video et un document a vue unique n'ouvrent rien`() {
        val video = bubble("m4", piece("v.mp4", "video/mp4").copy(isViewOnce = true))
        val document = bubble("m5", piece("d.pdf", "application/pdf").copy(isViewOnce = true, openedOnDevice = true))

        assertThat(ThreadPieceOpener.of(video, video.files.single())).isEqualTo(ThreadPieceOpening.Nothing)
        assertThat(ThreadPieceOpener.of(document, document.files.single())).isEqualTo(ThreadPieceOpening.Nothing)
    }

    @Test
    fun `une video floue s'ouvre dans la couche securisee et un document flou n'ouvre rien`() {
        val video = bubble("m6", piece("v.mp4", "video/mp4").copy(isBlurred = true))
        val document = bubble("m7", piece("d.pdf", "application/pdf").copy(isBlurred = true, openedOnDevice = true))

        assertThat((ThreadPieceOpener.of(video, video.files.single()) as ThreadPieceOpening.Video).secure).isTrue()
        assertThat(ThreadPieceOpener.of(document, document.files.single())).isEqualTo(ThreadPieceOpening.Nothing)
    }
}
