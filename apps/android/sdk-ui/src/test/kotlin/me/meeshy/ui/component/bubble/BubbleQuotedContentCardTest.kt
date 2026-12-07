package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import org.junit.Test

private data class CardReaderPrefs(
    override val systemLanguage: String?,
    override val regionalLanguage: String? = null,
    override val customDestinationLanguage: String? = null,
) : LanguageResolver.ContentLanguagePreferences

/** L'auteur cité tel que la passerelle le sert : le TYPE du participant prouve son compte. */
private val member = ApiMessageSender(userId = "u-amani", type = "user")

private fun replyingTo(quoted: ApiMessageReplyPreview) =
    BubbleContentBuilder.build(
        ApiMessage(id = "m1", conversationId = "c1", senderId = "me", content = "Trop bien !", replyTo = quoted),
        currentUserId = "me",
        preferences = CardReaderPrefs("fr"),
    )

/** Répondre à un message-carte montre la carte dans la citation, la réponse dessous (iOS `QuotedContentCardTests`). */
class BubbleQuotedContentCardTest {

    @Test
    fun `a quoted tracked link becomes the citation card and leaves the quoted text`() {
        val content = replyingTo(ApiMessageReplyPreview(id = "q", content = "Regarde ça\nhttps://meeshy.me/l/Ab3xYz", sender = member))

        assertThat(content.replyToContentLink).isEqualTo(ContentLinkTarget.Tracked("Ab3xYz"))
        assertThat(content.replyToText).isEqualTo("Regarde ça")
    }

    @Test
    fun `a bare shared reel quotes as its card alone`() {
        val content = replyingTo(
            ApiMessageReplyPreview(
                id = "q",
                content = "🔗 Réel de Amani : https://meeshy.me/reel/0123456789abcdef01234567",
                sender = member,
            ),
        )

        assertThat(content.replyToContentLink).isInstanceOf(ContentLinkTarget.Content::class.java)
        assertThat(content.replyToText).isEmpty()
    }

    @Test
    fun `an ordinary link keeps the plain citation`() {
        val content = replyingTo(ApiMessageReplyPreview(id = "q", content = "https://example.com/a"))

        assertThat(content.replyToContentLink).isNull()
        assertThat(content.replyToText).isEqualTo("https://example.com/a")
    }

    @Test
    fun `a protected quote, a quoted media or an anonymous author never shows a card`() {
        val link = "https://meeshy.me/l/Ab3xYz"
        val photo = ApiMessageAttachment(id = "p1", mimeType = "image/jpeg", fileUrl = "https://cdn.example/full.jpg")

        assertThat(replyingTo(ApiMessageReplyPreview(id = "q", content = link, sender = member, isViewOnce = true)).replyToContentLink).isNull()
        assertThat(replyingTo(ApiMessageReplyPreview(id = "q", content = link, sender = member, attachments = listOf(photo))).replyToContentLink).isNull()
        assertThat(
            replyingTo(ApiMessageReplyPreview(id = "q", content = link, sender = ApiMessageSender(type = "anonymous"))).replyToContentLink,
        ).isNull()
    }

    @Test
    fun `quoting an end-to-end message asks the server for no card and keeps the address as text`() {
        val link = "https://meeshy.me/l/Ab3xYz"

        val content = replyingTo(ApiMessageReplyPreview(id = "q", content = link, sender = member, encryptionMode = "e2ee"))

        assertThat(content.replyToContentLink).isNull()
        assertThat(content.replyToText).isEqualTo(link)
    }

    @Test
    fun `quoting the same message outside end-to-end still shows its card`() {
        val link = "https://meeshy.me/l/Ab3xYz"

        listOf(null, "server", "hybrid").forEach { mode ->
            val content = replyingTo(ApiMessageReplyPreview(id = "q", content = link, sender = member, encryptionMode = mode))

            assertThat(content.replyToContentLink).isEqualTo(ContentLinkTarget.Tracked("Ab3xYz"))
        }
    }

    @Test
    fun `a quoted author whose account is not proven never shows a card and keeps the address as text`() {
        val link = "https://meeshy.me/l/Ab3xYz"

        listOf(null, ApiMessageSender(userId = "u-x"), ApiMessageSender(type = "system")).forEach { sender ->
            val content = replyingTo(ApiMessageReplyPreview(id = "q", content = link, sender = sender))

            assertThat(content.replyToContentLink).isNull()
            assertThat(content.replyToText).isEqualTo(link)
        }
    }

    @Test
    fun `a quoted user or bot still shows its card`() {
        val link = "https://meeshy.me/l/Ab3xYz"

        listOf("user", "bot").forEach { type ->
            val content = replyingTo(ApiMessageReplyPreview(id = "q", content = link, sender = ApiMessageSender(type = type)))

            assertThat(content.replyToContentLink).isEqualTo(ContentLinkTarget.Tracked("Ab3xYz"))
        }
    }
}
