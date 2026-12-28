package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ContentExitLaw
import me.meeshy.sdk.model.ForwardRefusalReason
import me.meeshy.sdk.model.MessageExitOffer
import me.meeshy.sdk.model.share.ShareAction
import me.meeshy.sdk.model.share.SharePlan
import me.meeshy.sdk.model.share.SharePlanner
import me.meeshy.sdk.model.share.ShareSubject
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFile
import me.meeshy.ui.component.bubble.BubbleImage
import me.meeshy.ui.component.bubble.DeliveryStatus
import org.junit.Test

/** #25206, #25346 — « Partager », dans la feuille d'envoi, emporte ce que la bulle affiche : son texte, ou son fichier et sa légende. */
class SendSheetShareOutTest {

    private val first = "665f1c2ab3e4d5f6a7b8c9d0"
    private val second = "665f1c2ab3e4d5f6a7b8c9d1"
    private val photo = BubbleImage(attachmentId = "a1", url = "https://gate.meeshy.me/f/a1.jpg")
    private val other = BubbleImage(attachmentId = "a2", url = "https://gate.meeshy.me/f/a2.jpg")
    private val contract = BubbleFile(attachmentId = "a3", name = "contrat.pdf", url = "https://gate.meeshy.me/f/a3.pdf")

    private fun bubble(
        id: String = first,
        text: String = "Bonjour",
        images: List<BubbleImage> = emptyList(),
        files: List<BubbleFile> = emptyList(),
        exitOffer: MessageExitOffer = MessageExitOffer.Unrestricted,
    ) = BubbleContent(
        messageId = id, text = text, isOutgoing = false, isTranslated = true, originalText = "Hello", senderName = null,
        showSenderName = false, isEdited = false, isDeleted = false, createdAtIso = null, images = images, files = files,
        exitOffer = exitOffer,
    )

    private fun planOf(vararg bubbles: BubbleContent): SharePlan = SharePlanner.plan(
        ShareSubject.Messages(
            bubbles.map { ApiMessage(id = it.messageId, conversationId = "c1", senderId = "o", content = it.text) }, "c1",
            conversationIsEncrypted = false,
        ).entry(),
        emptyList(),
    )

    private fun shared(sheet: ForwardUiState, vararg bubbles: BubbleContent, endToEnd: Boolean = false) =
        sheet.shareOut(bubbles.toList(), conversationIsEndToEnd = endToEnd, nowMillis = 0L)

    @Test
    fun `a text leaves in the words the bubble shows`() {
        assertThat(shared(ForwardUiState(first), bubble())).isEqualTo(SendSheetShareOut.Text("Bonjour"))
    }

    @Test
    fun `a photo leaves with its caption, a document with its name`() {
        assertThat(shared(ForwardUiState(first), bubble(images = listOf(photo))))
            .isEqualTo(SendSheetShareOut.File(first, "a1", name = null, caption = "Bonjour"))
        assertThat(shared(ForwardUiState(first), bubble(text = " ", files = listOf(contract))))
            .isEqualTo(SendSheetShareOut.File(first, "a3", name = "contrat.pdf", caption = null))
    }

    @Test
    fun `a chosen piece leaves alone, without the text of its message`() {
        val album = bubble(images = listOf(photo, other))
        assertThat(shared(ForwardUiState(first, pieceAttachmentId = "a2"), album))
            .isEqualTo(SendSheetShareOut.File(first, "a2", name = null, caption = null))
        assertThat(shared(ForwardUiState(first), album)).isNull()
    }

    @Test
    fun `the pieces that leave are those the sheet could hand over alone`() {
        val clip = BubbleFile(attachmentId = "v1", name = "clip.mp4", url = "https://gate.meeshy.me/f/v1.mp4", isVideo = true)
        val acked = bubble(images = listOf(photo), files = listOf(clip))

        assertThat(acked.piecesThatLeave(conversationIsEndToEnd = false, nowMillis = 0L)).containsExactly("a1", "v1")
        assertThat(acked.copy(deliveryStatus = DeliveryStatus.Failed).piecesThatLeave(conversationIsEndToEnd = false, nowMillis = 0L))
            .containsExactly("v1")
        assertThat(acked.piecesThatLeave(conversationIsEndToEnd = true, nowMillis = 0L)).isEmpty()
    }

    @Test
    fun `an encrypted piece stays in, and never hands over the text of its message in its place`() {
        val captioned = bubble(images = listOf(photo))
        assertThat(shared(ForwardUiState(first, pieceAttachmentId = "a1"), captioned, endToEnd = true)).isNull()
        assertThat(shared(ForwardUiState(first), captioned, endToEnd = true)).isEqualTo(SendSheetShareOut.Text("Bonjour"))
    }

    @Test
    fun `what may not leave Meeshy has no share, and a refused or absent message neither`() {
        val once = MessageExitOffer(ContentExitLaw.ViewOnce, holdsBlur = false, isEncrypted = false)
        val blurred = MessageExitOffer(ContentExitLaw.Ordinary, holdsBlur = true, isEncrypted = false)
        listOf(once, blurred).forEach { assertThat(shared(ForwardUiState(first), bubble(images = listOf(photo), exitOffer = it))).isNull() }
        assertThat(shared(ForwardUiState(first, refusal = ForwardRefusalReason.VIEW_ONCE), bubble())).isNull()
        assertThat(shared(ForwardUiState("665f1c2ab3e4d5f6a7b8c9ff"), bubble())).isNull()
    }

    @Test
    fun `several messages leave as their texts, in the order of the thread`() {
        val opening = bubble()
        val next = bubble(id = second, text = "Salut")
        val sheet = ForwardUiState(first, additionalSourceMessageIds = listOf(second), plan = planOf(opening, next))
        assertThat(sheet.plan?.offers(ShareAction.SHARE_OUT)).isTrue()
        assertThat(shared(sheet, next, opening)).isEqualTo(SendSheetShareOut.Text("Bonjour\nSalut"))
        val flame = next.copy(exitOffer = MessageExitOffer(ContentExitLaw.timedFlame(60), holdsBlur = false, isEncrypted = false))
        assertThat(shared(sheet, flame, opening)).isEqualTo(SendSheetShareOut.Text("Bonjour"))
    }
}
