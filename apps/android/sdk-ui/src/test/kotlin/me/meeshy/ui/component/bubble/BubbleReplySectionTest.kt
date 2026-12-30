package me.meeshy.ui.component.bubble

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private object NatureReader : LanguageResolver.ContentLanguagePreferences {
    override val systemLanguage: String = "fr"
    override val regionalLanguage: String? = null
    override val customDestinationLanguage: String? = null
}

/** #26824 — « Message supprimé » ne se dit que d'un message supprimé, et un vocal cité porte l'icône du son. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class BubbleReplySectionTest {

    @get:Rule
    val compose = createComposeRule()

    private fun quoting(vararg pieces: ApiMessageAttachment, content: String = "", deletedAt: String? = null): BubbleContent =
        BubbleContentBuilder.build(
            ApiMessage(
                id = "m1",
                conversationId = "c1",
                senderId = "me",
                content = "ok",
                replyTo = ApiMessageReplyPreview(id = "q", content = content, attachments = pieces.toList(), deletedAt = deletedAt),
            ),
            currentUserId = "me",
            preferences = NatureReader,
        )

    private fun piece(mimeType: String, name: String? = null) = ApiMessageAttachment(
        id = "p1", mimeType = mimeType, fileUrl = "https://cdn.example/p1", originalName = name,
        isViewOnce = false, isBlurred = false, isEncrypted = false,
    )

    private fun show(content: BubbleContent) = compose.setContent {
        MeeshyTheme { BubbleReplySection(content = content, onColor = Color.Blue, onReplyPreviewClick = null) }
    }

    private fun says(words: String) = compose.onNodeWithText(words, useUnmergedTree = true)
    private fun icon(kind: ReplyMediaKind) = compose.onNodeWithTag(quotedMediaIconTag(kind), useUnmergedTree = true)

    @Test
    fun `a quoted message that says nothing is not called deleted`() {
        show(quoting())

        says("Message deleted").assertDoesNotExist()
        says("Media").assertExists()
    }

    @Test
    fun `a deleted quoted message says so, and nothing it carried`() {
        show(quoting(piece("image/jpeg"), content = "secret", deletedAt = "2026-12-30T00:00:00Z").copy(replyToText = "secret"))

        says("Message deleted").assertExists()
        says("secret").assertDoesNotExist()
    }

    @Test
    fun `a quoted voice wears the sound icon, never the paperclip`() {
        show(quoting(piece("audio/mp4")))

        icon(ReplyMediaKind.Audio).assertExists()
        icon(ReplyMediaKind.File).assertDoesNotExist()
        says("Audio").assertExists()
    }

    @Test
    fun `a quoted file keeps the paperclip and its name`() {
        show(quoting(piece("application/pdf", name = "Devis.pdf")))

        icon(ReplyMediaKind.File).assertExists()
        says("Devis.pdf").assertExists()
    }

    @Test
    fun `each nature has its own icon, a text has none`() {
        assertThat(ReplyMediaKind.Audio.icon).isSameInstanceAs(MeeshyIcons.Waveform)
        val icons = (ReplyMediaKind.entries - ReplyMediaKind.None).map { it.icon }
        assertWithMessage("une icône par nature").that(icons.toSet()).hasSize(icons.size)
        assertThat(icons).doesNotContain(null)
        assertThat(ReplyMediaKind.None.icon).isNull()
    }
}
